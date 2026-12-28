// A page for the tests of js/ui.js and js/pages/*: just enough of a DOM in plain JavaScript (elements, text, classes,
// attributes, events that bubble, and selectors of tags, classes, ids, attributes, :not() and descendants). No layout
// and no styles: what is tested is what a page says and does, not how it looks.
// page() puts it on globalThis (document, window's events, localStorage, location) and gives the test its levers.
class N {
  constructor() { this.parentNode = null; }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === globalThis.document.documentElement; }
  get nextSibling() { const k = this.parentNode ? this.parentNode.childNodes : []; return k[k.indexOf(this) + 1] || null; }
  get previousSibling() { const k = this.parentNode ? this.parentNode.childNodes : []; return k[k.indexOf(this) - 1] || null; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
}
class T extends N { constructor(t) { super(); this.textContent = String(t); } }
class E extends N {
  constructor(tag) { super(); Object.assign(this, { tagName: String(tag).toUpperCase(), childNodes: [], attrs: {}, dataset: {}, style: { setProperty(k, v) { this[k] = v; } }, on: {}, hidden: false, disabled: false, value: '', scrollLeft: 0, scrollTop: 0 }); }
  get className() { return this.attrs.class || ''; } set className(v) { this.attrs.class = String(v); }
  get classList() {
    const has = () => new Set(this.className.split(/\s+/).filter(Boolean)), put = (s) => { this.className = [...s].join(' '); };
    return { contains: (c) => has().has(c), add: (...c) => put(new Set([...has(), ...c])), remove: (...c) => put([...has()].filter((x) => !c.includes(x))), toggle: (c, on = !has().has(c)) => { put(on ? new Set([...has(), c]) : [...has()].filter((x) => x !== c)); return on; } };
  }
  get children() { return this.childNodes.filter((c) => c instanceof E); } get firstChild() { return this.childNodes[0] || null; } get parentElement() { return this.parentNode instanceof E ? this.parentNode : null; } get firstElementChild() { return this.children[0] || null; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); } set textContent(t) { for (const c of [...this.childNodes]) c.remove(); if (t !== '') this.appendChild(new T(t)); }
  set innerHTML(h) { this.content = new E('fragment'); if (h) this.content.appendChild(new E((/<([a-z]+)/i.exec(h) || [])[1] || 'span')); }   // (only for U.svg's template: an icon is an empty element)
  insertBefore(c, ref) { c.remove(); const i = ref ? this.childNodes.indexOf(ref) : -1; this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, c); c.parentNode = this; return c; }
  appendChild(c) { return this.insertBefore(c, null); } before(c) { this.parentNode.insertBefore(c, this); } after(c) { this.parentNode.insertBefore(c, this.nextSibling); } prepend(...c) { const f = this.firstChild; for (const x of c) this.insertBefore(x instanceof N ? x : new T(x), f); }
  get options() { return this.querySelectorAll('option'); }
  cloneNode(deep) { const c = new E(this.tagName); Object.assign(c.attrs, this.attrs); Object.assign(c.dataset, this.dataset); if (deep) for (const k of this.childNodes) c.appendChild(k instanceof E ? k.cloneNode(true) : new T(k.textContent)); return c; }
  removeChild(c) { this.childNodes.splice(this.childNodes.indexOf(c), 1); c.parentNode = null; if (c instanceof E && c.contains(document.activeElement)) document.activeElement = document.body; return c; }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  setAttribute(k, v) { this.attrs[k] = String(v); } removeAttribute(k) { delete this.attrs[k]; } hasAttribute(k) { return k in this.attrs; }
  getAttribute(k) { const d = k.startsWith('data-') ? this.dataset[k.slice(5).replace(/-(.)/g, (_, c) => c.toUpperCase())] : undefined; return d !== undefined ? String(d) : k in this.attrs ? this.attrs[k] : null; }
  matches(sel) {
    const one = (el, s) => {
      for (const [, tag, id, cls, attr, val, not, pseudo] of s.matchAll(/([a-z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="((?:\\.|[^"\\])*)")?\]|:not\(([^)]*)\)|:([\w-]+)/gi)) {
        if (tag && el.tagName !== tag.toUpperCase()) return false; if (id && el.id !== id) return false; if (cls && !el.classList.contains(cls)) return false;
        if (attr && (val === undefined ? el.getAttribute(attr) == null : el.getAttribute(attr) !== val.replace(/\\(.)/g, '$1'))) return false;
        if (not && one(el, not)) return false; if (pseudo && !(pseudo === 'disabled' && el.disabled)) return false;
      }
      return true;
    };
    if (/[>+~](?![^[]*\])/.test(sel)) throw new Error('tests/_dom.mjs does not know this selector: ' + sel);
    return sel.split(',').some((s) => { const parts = s.trim().split(/\s+(?![^[]*\])/); if (!one(this, parts.pop())) return false; let el = this.parentNode; while (parts.length) { while (el && !one(el, parts[parts.length - 1])) el = el.parentNode; if (!el) return false; parts.pop(); el = el.parentNode; } return true; });
  }
  closest(sel) { for (let el = this; el; el = el.parentNode) if (el.matches(sel)) return el; return null; }
  querySelectorAll(sel) { const out = []; const walk = (el) => { for (const c of el.children) { if (c.matches(sel)) out.push(c); walk(c); } }; walk(this); return out; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(t, fn, o) { const k = o === true || (o && o.capture) ? 'capture ' + t : t; (this.on[k] = this.on[k] || new Set()).add(fn); } removeEventListener(t, fn) { for (const k of [t, 'capture ' + t]) if (this.on[k]) this.on[k].delete(fn); }
  focus() { document.activeElement = this; } blur() { document.activeElement = document.body; }
  click() { fire(this, 'click'); } scrollIntoView() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }; }
}
for (const k of ['id', 'href', 'title', 'type', 'name', 'placeholder']) Object.defineProperty(E.prototype, k, { get() { return this.attrs[k] || ''; }, set(v) { this.attrs[k] = String(v); } });

/** An event at an element: from the document down to it for who listens on the way (capture), then up again. */
export function fire(el, type, props) {
  const e = Object.assign({ type, target: el, preventDefault() { e.defaultPrevented = true; }, stopPropagation() { e.stopped = true; } }, props);
  const way = []; for (let n = el; n; n = n.parentNode || (n === globalThis.document.documentElement ? globalThis.document : null)) way.push(n);
  for (const [k, ns] of [['capture ' + type, [...way].reverse()], [type, way]]) for (const n of ns) if (!e.stopped) { e.currentTarget = n; for (const fn of [...(n.on && n.on[k] ? n.on[k] : [])]) fn(e); }
  return e;
}

export function page() {
  const store = new Map(), win = new E('window'), html = new E('html'), body = new E('body'); html.appendChild(body);
  const document = Object.assign(new E('document'), { documentElement: html, body, readyState: 'loading', hidden: false, activeElement: body, createElement: (t) => new E(t), createElementNS: (_, t) => new E(t), createTextNode: (t) => new T(t), getSelection: () => null, elementFromPoint: () => null });
  document.querySelectorAll = (s) => html.querySelectorAll(s); document.querySelector = (s) => html.querySelector(s);
  class Watcher { observe() {} unobserve() {} disconnect() {} }
  Object.assign(globalThis, { window: globalThis, document, Node: N, MutationObserver: Watcher, ResizeObserver: Watcher, IntersectionObserver: Watcher, CSS: { escape: (s) => String(s).replace(/["\\]/g, '\\$&') },
    addEventListener: (t, fn) => win.addEventListener(t, fn), removeEventListener: (t, fn) => win.removeEventListener(t, fn), matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), getComputedStyle: () => ({ getPropertyValue: () => '' }), innerWidth: 1200,
    location: { hash: '#/', origin: 'https://x.test', pathname: '/', search: '' }, history: { state: null, replaceState(s, _, u) { this.state = s; if (u) globalThis.location.hash = u; }, pushState() {} }, localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); }, key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } } });
  // timers that outlive a test (the ages, a page's minute) shall not hold the test process open
  for (const k of ['setInterval', 'setTimeout']) { const f = globalThis[k]; globalThis[k] = (...a) => { const t = f(...a); if (t && t.unref) t.unref(); return t; }; }
  return {
    document, store,
    /** what another tab of the site does: writes to the storage both share (undefined: removes; key null: clears it) */
    otherTab(key, value) { if (key === null) store.clear(); else if (value === undefined) store.delete(key); else store.set(key, JSON.stringify(value)); fire(win, 'storage', { key }); },
    /** the tab goes to the background, or comes back */
    hide(on) { document.hidden = on; for (const fn of [...(document.on.visibilitychange || [])]) fn({}); },
    /** the window changes its size: a phone's address bar or its keyboard comes or goes */
    resize() { fire(win, 'resize'); },
  };
}
