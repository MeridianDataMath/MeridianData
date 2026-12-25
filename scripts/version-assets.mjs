#!/usr/bin/env node
/**
 * Run by the deploy after the cards (.github/workflows/pages.yml): each of the site's scripts and stylesheets (js/, css/,
 * vendor/) gets its content into its name, js/app.js → js/app.<the first 10 hex of its SHA-256>.js, and every page (each
 * .html in the folder: index.html and the share pages under a/, p/ and s/) asks for it by that name. So one name is one
 * content for good: _headers lets browsers keep these files a year without asking again, and a file of the last release
 * can never be mistaken for one of this release. (Before, only a ?v=<hash> was added, which the host ignores: for half a
 * minute after a deploy a new page could get an old script under its new address, and its browser kept that for a year.)
 * Then every reference is checked to name a file that is there with that content; one that does not fails the run.
 * index.html also gets the deploy's build id (<meta name="md-build">, from the names of everything it loads), and so do the
 * other pages made of it (scripts/build-pages.mjs): a page left open for a while compares it with the live one before it
 * loads a lazy group (MD.need), and reloads when they differ.
 * The workflow gets it as this step's output `build`: the health job looks for it on the live site after the deploy.
 *
 * What the releases of the last two weeks served stays served, so a page opened before a deploy finds its own files: the
 * live site's data/assets.json lists them with the last time a release used them, and each is taken over from the live
 * site when its content is still what its name says. One that cannot be read is left out: the page that asks for it gets
 * a 404 and loads itself again. Nothing about them fails the deploy.
 *   node scripts/version-assets.mjs --dist dist [--site https://…]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** src="js/app.js", href="/css/app.css" and the like: [whole match, attribute, leading slash, path, query] */
export const REF = /\b(src|href)="(\/?)((?:js|css|vendor)\/[^"?#]+\.(?:js|css))(\?[^"]*)?"/g;
const DIRS = ['js', 'css', 'vendor'], KIND = /\.(?:js|css)$/, NAMED = /\.([0-9a-f]{10})(\.(?:js|css))$/;
export const KEEP_DAYS = 14, KEEP_MAX = 500;
const short = (body) => crypto.createHash('sha256').update(body).digest('hex').slice(0, 10);
/** js/app.js with its content's hash in it: js/app.0123456789.js */
export const nameFor = (p, hash) => p.replace(NAMED, '$2').replace(/(\.(?:js|css))$/, `.${hash}$1`);

/** A page with each reference under the name `nameOf(path)` gives (null: the file is missing, which throws) */
export function versionPage(html, nameOf) {
  return html.replace(REF, (m, attr, slash, p) => {
    const name = nameOf(p); if (!name) throw new Error(`${p} is referenced but not there`);
    return `${attr}="${slash}${name}"`;
  });
}
/** The build id of index.html: the first 12 hex of the SHA-256 of every name it asks for, sorted */
export function buildId(html) {
  const refs = Array.from(new Set(Array.from(html.matchAll(REF), (m) => m[3] + (m[4] || '')))).sort();
  return crypto.createHash('sha256').update(refs.join('\n')).digest('hex').slice(0, 12);
}
const BUILD = /<meta name="md-build" content="[^"]*">/;
/** index.html with its build id in <meta name="md-build"> (throws when the tag is not there) */
export function stampBuild(html, id) {
  if (!BUILD.test(html)) throw new Error('index.html has no <meta name="md-build">');
  return html.replace(BUILD, () => `<meta name="md-build" content="${id}">`);
}
/** The references of a page that do not name a file by its content, in words (empty: all do). `hashOf(path)`: the hash of
 *  the file of exactly that name, null when there is none */
export function unversioned(html, hashOf) {
  const out = [];
  for (const m of html.matchAll(REF)) {
    const ref = m[3] + (m[4] || ''), named = NAMED.exec(m[3]), is = hashOf(m[3]);
    if (!is) out.push(`${ref} (not there)`); else if (!named || m[4]) out.push(`${ref} (want ${nameFor(m[3], is)})`); else if (named[1] !== is) out.push(`${ref} (its content is ${is})`);
  }
  return out;
}

/** The files the live site's list names that this release does not have and one of the last `days` used, newest first */
export const toKeep = (live, current, now, days = KEEP_DAYS, max = KEEP_MAX) => Object.entries((live && live.files) || {})
  .filter(([p, at]) => !current.has(p) && KIND.test(p) && DIRS.includes(p.split('/')[0]) && /^[\w.-]+(?:\/[\w.-]+)+$/.test(p) && !p.includes('..') && at > now - days * 86400000 && at <= now + 3600000)
  .sort((a, b) => b[1] - a[1]).slice(0, max);

/** Takes over what earlier releases served from the live site → { files: { path: last use }, said: in words } */
export async function keepPrevious({ dist, site, current, now, fetchImpl = globalThis.fetch, pause = 1500 }) {
  const files = {}; let live = null, none = false;
  const ask = async (rel, take) => {
    for (let i = 0; ; i++) {
      try {
        const r = await fetchImpl(`${site}/${rel}`, { signal: AbortSignal.timeout(15000), cache: 'no-store' });
        if (r.status === 404 || (r.ok && /text\/html/i.test(r.headers.get('content-type') || ''))) return null;   // (a host that answers a missing file with its page)
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return await take(r);
      } catch (e) { if (i >= 2) throw e; await new Promise((done) => setTimeout(done, pause)); }
    }
  };
  try { live = await ask('data/assets.json', (r) => r.json()); none = live === null; }
  catch (e) { return { files, said: `::warning::the live site's list of scripts was not read (${e.message}): files of earlier releases are left out, a page opened before this deploy loads itself again when it needs one` }; }
  if (none) {
    // the first release with such names: pages opened before it ask for the plain ones
    for (const p of current) { const plain = p.replace(NAMED, '$2'); fs.copyFileSync(path.join(dist, p), path.join(dist, plain)); files[plain] = now; }
    return { files, said: `the live site has no list of scripts yet: the ${current.size} plain names stay for pages opened before this deploy` };
  }
  const want = toKeep(live, current, now), lost = []; let next = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < want.length) {
      const [p, at] = want[next++];
      try {
        const body = await ask(p, async (r) => Buffer.from(await r.arrayBuffer())), named = NAMED.exec(p);
        if (!body) throw new Error('not there'); if (named && short(body) !== named[1]) throw new Error('not the content its name says');
        fs.mkdirSync(path.dirname(path.join(dist, p)), { recursive: true }); fs.writeFileSync(path.join(dist, p), body); files[p] = at;
      } catch (e) { lost.push(`${p}: ${e.message}`); }
    }
  }));
  return { files, said: `${Object.keys(files).length} files of the last ${KEEP_DAYS} days' releases stay served${lost.length ? `\n::warning::${lost.length} not taken over: ${lost.slice(0, 5).join('; ')}` : ''}` };
}

export async function main(argv, { fetchImpl = globalThis.fetch, now = Date.now(), env = process.env, log = console.log, pause } = {}) {
  const at = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
  const dist = path.resolve(at('--dist', 'dist')), site = String(at('--site', '')).replace(/\/+$/, '');
  const walk = (d, take) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, take); else take(p); } };
  // every script and stylesheet under its content's name, whether or not a page names it (js/share.js without share pages)
  const names = new Map(), current = new Set();
  for (const d of DIRS) if (fs.existsSync(path.join(dist, d))) walk(path.join(dist, d), (f) => {
    if (!KIND.test(f)) return;
    const p = path.relative(dist, f).split(path.sep).join('/'), map = f + '.map';
    // the script's source map (scripts/minify.mjs) first, under its own content's name: the script's last line gives it, and
    // is part of what names the script. The map is for a browser's developer tools and stays with this release only
    if (fs.existsSync(map)) { const m = nameFor(p, short(fs.readFileSync(map))) + '.map'; fs.renameSync(map, path.join(dist, m)); fs.appendFileSync(f, `//# sourceMappingURL=${path.posix.basename(m)}\n`); }
    const name = nameFor(p, short(fs.readFileSync(f)));
    if (name !== p) fs.renameSync(f, path.join(dist, name));
    names.set(p, name); names.set(name, name); current.add(name);
  });
  const pages = []; walk(dist, (f) => { if (f.endsWith('.html')) pages.push(f); });
  let changed = 0;
  for (const p of pages) { const a = fs.readFileSync(p, 'utf8'), b = versionPage(a, (x) => names.get(x) || null); if (a !== b) { fs.writeFileSync(p, b); changed++; } }
  const memo = new Map(), hashOf = (p) => { if (!memo.has(p)) { const f = path.join(dist, p); memo.set(p, fs.existsSync(f) ? short(fs.readFileSync(f)) : null); } return memo.get(p); };
  const bad = [];
  for (const p of pages) for (const x of unversioned(fs.readFileSync(p, 'utf8'), hashOf)) bad.push(`${path.relative(dist, p)}: ${x}`);
  if (bad.length) { for (const b of bad.slice(0, 20)) console.error('::error::not named by its content: ' + b); return 1; }
  const idx = path.join(dist, 'index.html'), html = fs.readFileSync(idx, 'utf8'), id = buildId(html);
  fs.writeFileSync(idx, stampBuild(html, id));
  for (const p of pages) { const h = p === idx ? '' : fs.readFileSync(p, 'utf8'); if (BUILD.test(h)) fs.writeFileSync(p, stampBuild(h, id)); }
  log(`named by their content: ${current.size} scripts and stylesheets, in ${changed} of ${pages.length} pages; build ${id}`);
  const kept = site ? await keepPrevious({ dist, site, current, now, fetchImpl, pause }) : { files: {}, said: 'no --site: files of earlier releases are left out' };
  log(kept.said);
  fs.mkdirSync(path.join(dist, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'data/assets.json'), JSON.stringify({ v: 1, at: now, files: Object.assign(kept.files, Object.fromEntries([...current].sort().map((p) => [p, now]))) }));
  // (without it the health job only leaves that comparison out: nothing to stop a deploy for)
  if (env.GITHUB_OUTPUT) try { fs.appendFileSync(env.GITHUB_OUTPUT, `build=${id}\n`); } catch (e) { log(`::warning::the build id was not passed on: ${e.message}`); }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
