// Every name in the code exists. One that does not throws the first time its line runs, and no test runs every line: in
// October 2026 the Favorites page stood on "Loading…" for 21 hours over one (LB, declared in the function next door).
// The TypeScript compiler reads all files in about a second; only what it says about names, constants written to, code
// that cannot run and syntax counts here, nothing about types.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), bin = path.join(root, 'node_modules/typescript/bin/tsc'), slash = (p) => p.replace(/\\/g, '/');
const COUNTS = /error TS(?:2304|2552|18004|2588|1117|7027|1\d{3}): /;   // no such name (with a guess, in a shorthand), a constant written to, two properties of one name, never reached, syntax

test('every name in the code exists', { skip: fs.existsSync(bin) ? false : 'typescript is not installed (npm ci; the deploy installs it ahead of the tests)' }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'md-names-')), put = (f, s) => fs.writeFileSync(path.join(d, f), s); test.after(() => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }); } catch (_) {} });
  put('env.d.ts', 'declare var MD: any, Chart: any, module: any, process: any, Buffer: any, global: any, setImmediate: any, clearImmediate: any;');
  put('probe.js', '(() => { const here = 1; return here + nowhere; })();');   // the check checks itself: this one it has to find
  put('tsconfig.json', JSON.stringify({ compilerOptions: { allowJs: true, checkJs: true, noEmit: true, target: 'esnext', module: 'esnext', moduleResolution: 'bundler', noResolve: true, types: [], lib: ['dom', 'dom.iterable', 'esnext'], allowUnreachableCode: false, moduleDetection: 'legacy', skipLibCheck: true },
    files: ['env.d.ts', 'probe.js'], include: ['js/**/*.js', 'scripts/**/*.mjs', 'agent/*.mjs', 'worker/**/*.js', 'cron/**/*.js', 'tests/**/*.mjs'].map((g) => slash(root) + '/' + g), exclude: [slash(root) + '/js/dev'] }));
  const r = spawnSync(process.execPath, [bin, '-p', d, '--pretty', 'false'], { cwd: d, encoding: 'utf8', maxBuffer: 1 << 26 });
  const said = String(r.stdout).split(/\r?\n/).filter((l) => COUNTS.test(l)).map((l) => slash(path.relative(root, path.resolve(d, l.replace(/\(\d+,\d+\): .*/, ''))) + (/\(\d+,\d+\): .*/.exec(l) || [''])[0]).replace(/^.*(?=probe\.js)/, ''));
  assert.deepEqual(said, ["probe.js(1,40): error TS2304: Cannot find name 'nowhere'."], r.error ? String(r.error) : 'a name that is nowhere (or code that cannot be meant)');
});
