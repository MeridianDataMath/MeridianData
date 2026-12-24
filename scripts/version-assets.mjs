#!/usr/bin/env node
/**
 * Run by the deploy after the cards (.github/workflows/pages.yml): every page's reference to one of the site's scripts or
 * stylesheets (js/, css/, vendor/) gets ?v=<the first 10 hex of the file's SHA-256>. A file that changes gets a new
 * address, so _headers can let browsers keep those files a year without asking again (immutable). The pages are every
 * .html in the folder: index.html and the share pages under a/, p/ and s/.
 * Then every such reference is checked to carry the version of the file as it is: one without would be held a year by
 * browsers after its file changed, so the run fails instead (nothing deploys).
 * index.html also gets the deploy's build id (<meta name="md-build">, from the versions of everything it loads): a page left
 * open across a deploy compares it with the live one before it loads a lazy group (MD.need), and reloads when they differ.
 * The workflow gets it as this step's output `build`: the health job looks for it on the live site after the deploy.
 *   node scripts/version-assets.mjs --dist dist
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** src="js/app.js", href="/css/app.css" and the like: [whole match, attribute, leading slash, path, query] */
export const REF = /\b(src|href)="(\/?)((?:js|css|vendor)\/[^"?#]+\.(?:js|css))(\?[^"]*)?"/g;

/** A page with each reference versioned by `hashOf(path)` (null: the file is missing, which throws) */
export function versionPage(html, hashOf) {
  return html.replace(REF, (m, attr, slash, p) => {
    const h = hashOf(p); if (!h) throw new Error(`${p} is referenced but not there`);
    return `${attr}="${slash}${p}?v=${h}"`;
  });
}
/** The build id of a versioned index.html: the first 12 hex of the SHA-256 of every versioned reference in it, sorted */
export function buildId(html) {
  const refs = Array.from(new Set(Array.from(html.matchAll(REF), (m) => m[3] + (m[4] || '')))).sort();
  return crypto.createHash('sha256').update(refs.join('\n')).digest('hex').slice(0, 12);
}
/** index.html with its build id in <meta name="md-build"> (throws when the tag is not there) */
export function stampBuild(html, id) {
  const re = /<meta name="md-build" content="[^"]*">/;
  if (!re.test(html)) throw new Error('index.html has no <meta name="md-build">');
  return html.replace(re, () => `<meta name="md-build" content="${id}">`);
}
/** The references of a page that do not carry their file's version, in words (empty: all do) */
export function unversioned(html, hashOf) {
  const out = [];
  for (const m of html.matchAll(REF)) { const want = '?v=' + hashOf(m[3]); if (m[4] !== want) out.push(`${m[3]}${m[4] || ''} (want ${want})`); }
  return out;
}

function main(argv) {
  const at = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
  const dist = path.resolve(at('--dist', 'dist'));
  const memo = new Map();
  const hashOf = (p) => {
    if (!memo.has(p)) { const f = path.join(dist, p); memo.set(p, fs.existsSync(f) ? crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 10) : null); }
    return memo.get(p);
  };
  const pages = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.html')) pages.push(p); } };
  walk(dist);
  let changed = 0;
  for (const p of pages) { const a = fs.readFileSync(p, 'utf8'), b = versionPage(a, hashOf); if (a !== b) { fs.writeFileSync(p, b); changed++; } }
  const bad = [];
  for (const p of pages) for (const x of unversioned(fs.readFileSync(p, 'utf8'), hashOf)) bad.push(`${path.relative(dist, p)}: ${x}`);
  if (bad.length) { for (const b of bad.slice(0, 20)) console.error('::error::not versioned: ' + b); process.exit(1); }
  const idx = path.join(dist, 'index.html'); const html = fs.readFileSync(idx, 'utf8'); const id = buildId(html);
  fs.writeFileSync(idx, stampBuild(html, id));
  console.log(`versioned: ${memo.size} scripts and stylesheets in ${changed} of ${pages.length} pages; build ${id}`);
  // (without it the health job only leaves that comparison out: nothing to stop a deploy for)
  if (process.env.GITHUB_OUTPUT) try { fs.appendFileSync(process.env.GITHUB_OUTPUT, `build=${id}\n`); } catch (e) { console.log(`::warning::the build id was not passed on: ${e.message}`); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
