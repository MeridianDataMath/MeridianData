#!/usr/bin/env node
/**
 * Run by the deploy once the build tools are there, before the files get their names (.github/workflows/pages.yml): makes
 * the site's own scripts and stylesheets in dist/ (js/, css/) smaller with esbuild. Comments and spaces go, and names that
 * live inside a function get short; what the scripts share (window.MD and all that is on it), property names and texts
 * stay as they are. One file stays one file: they are classic scripts that run in index.html's order. The repository's
 * files are not touched, and the local copy serves those. vendor/ comes small already.
 * Each script gets a source map beside it (js/app.js.map: the file as written, comments included), which nobody but a
 * browser's developer tools asks for: an error or a breakpoint there reads as in the repository. The naming step
 * (version-assets.mjs) gives the map a name made of its content too and writes that name into the script's last line.
 * A file esbuild cannot read fails the run: a browser could not read it either.
 *   node scripts/minify.mjs --dist dist
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The newest language level the scripts themselves need (?. and ?? in js/util.js, which every page loads): esbuild then
// neither rewrites anything for older browsers nor uses anything a browser that runs the site today could not read.
export const TARGET = ['es2020', 'chrome87', 'firefox78', 'safari14.1'];
// utf8: the texts keep their "—", "·" and "≈" (escaped by default, which is longer; the pages are UTF-8, as they were)
export const options = (file) => (file.endsWith('.css')
  ? { loader: 'css', minify: true, target: TARGET, charset: 'utf8', legalComments: 'none' }
  : { loader: 'js', minify: true, target: TARGET, charset: 'utf8', legalComments: 'none', sourcemap: 'external', sourcefile: path.posix.basename(file), sourcesContent: true });

export async function main(argv, { transform, log = console.log } = {}) {
  const dist = path.resolve(argv.includes('--dist') ? argv[argv.indexOf('--dist') + 1] : 'dist');
  const run = transform || (await import('esbuild')).transform;
  const files = ['js', 'css'].flatMap((d) => fs.readdirSync(path.join(dist, d), { recursive: true }).map((f) => d + '/' + String(f).split(path.sep).join('/'))).filter((f) => /\.(?:js|css)$/.test(f)).sort();
  const sum = { js: [0, 0], css: [0, 0] }, bad = [];
  await Promise.all(files.map(async (f) => {
    const at = path.join(dist, f), was = fs.readFileSync(at, 'utf8');
    try {
      const r = await run(was, options(f));
      for (const w of r.warnings || []) log(`::warning file=${f}${w.location ? ',line=' + w.location.line : ''}::${w.text}`);
      fs.writeFileSync(at, r.code); if (r.map) fs.writeFileSync(at + '.map', r.map);
      const s = sum[f.split('.').pop()]; s[0] += Buffer.byteLength(was); s[1] += Buffer.byteLength(r.code);
    } catch (e) { for (const x of (e.errors && e.errors.length ? e.errors : [{ text: e.message }])) bad.push(`::error file=${f}${x.location ? ',line=' + x.location.line : ''}::${f}${x.location ? ' line ' + x.location.line : ''}: ${x.text}`); }
  }));
  for (const b of bad.sort()) log(b);
  if (bad.length) return 1;
  const kb = (n) => Math.round(n / 1024) + ' KB';
  log(`made smaller: ${files.length} files, scripts ${kb(sum.js[0])} → ${kb(sum.js[1])}, stylesheets ${kb(sum.css[0])} → ${kb(sum.css[1])}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
