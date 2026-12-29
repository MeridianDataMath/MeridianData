#!/usr/bin/env node
/**
 * The deploy's gate for the Predict snapshot (.github/workflows/pages.yml): copies it from a checkout of the snapshot
 * repository into data/, taking only the files the snapshot machine publishes, and refuses one that would break or
 * mislead the site. The snapshot is taken as data only: no link, no other name, nothing that is not JSON.
 *   node scripts/check-snapshot.mjs --from .snap-repo --to data [--accepted data/cache/predict-accepted]
 * A refused snapshot does not stop the perps data and the code: the last one accepted here goes out again (--accepted, a
 * copy the deploy's cache keeps), with a warning and the reason in the step's output `refused`, which the health job tells.
 * Without such a copy the run fails (exit 1: nothing deploys, and the live site keeps what it has). Refused:
 *   - one that is not there: its repository could not be read (the workflow then leaves no folder)
 *   - no predict.json, or one without Predict data
 *   - a predict.json naming a questions file (predict-questions.json) the snapshot lacks: the Questions page would be empty
 *   - no predict-status.json with a build time: the pages, the Data status page and the health check read the age there
 *   - a file that is not JSON, or one over 25 MB (Cloudflare's limit for one file)
 *   - more than MAX_FILES files or MAX_BYTES in all (2,230 files and 29 MB on 2026-10-24): a runaway build or a
 *     tampered repository must not push the deploy past Cloudflare's 20,000-file limit
 *   - one that says it is incomplete (health.complete), was built over MAX_AGE ago or in the future, names a wallet,
 *     question or slip file it lacks, or whose parts were built at different times
 *   - one built before the accepted copy kept here (renewed about every hour, KEEP_EVERY), with over 5% fewer
 *     predictions or bettors, without a part that copy has, or with an empty list of questions: all of it only grows, so that
 *     is an old copy or a build cut short. Where it is meant, ACCEPT_DROP=true lets it through once (the workflow's box)
 *   - one with a wallet, question or slip file that holds nothing
 * How near it is to its limits is printed every time, with a warning from 70% on.
 * A left-out wallet's own file (U.EXCLUDED), which a snapshot from an older builder could hold, is not copied; a snapshot
 * that names one anywhere else (built with an older list than the site's) is refused, so no file or share page holds it.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MAX_FILES = 8000, MAX_BYTES = 150e6, MAX_FILE = 25e6, NEAR = 0.7;
/** Older than this, a snapshot is not taken any more: a week, the age at which the site also drops a perps row it could not
 *  renew (CARRY_MAX_MS, build-snapshot.mjs). The pages call it stale after two hours and the health job says so daily, so a
 *  machine that stopped is long known by then */
export const MAX_AGE = 7 * 86400000;
/** A build time further ahead than this is a wrong clock: the pages and the health check would take it for fresh for good */
export const AHEAD_MAX = 10 * 60000;
export const DROP_MAX = 0.05;   // as the snapshot machine checks before its push
/** The accepted copy is renewed once a snapshot this much newer is accepted: with a build every half hour, a few minutes early or
 *  late, every second one, not 37 MB on every run. What goes out in place of a newest one that cannot be taken is then hardly
 *  older than what was live */
export const KEEP_EVERY = 50 * 60000;
/** The parts one build writes with one build time (the wallet, question and slip files carry none) */
const PARTS = ['predict.json', 'predict-status.json', 'predict-questions.json', 'predict-ideas.json'];
/** The names the snapshot machine publishes, relative with forward slashes */
export const NAME = /^(predict\.json|predict-status\.json|predict-ideas\.json|predict-questions\.json|bettors\/0x[0-9a-f]{40}\.json|questions\/0x[0-9a-fA-F]{64}\.json|slips\/[0-9a-f]{2}\.json)$/;

/** The files to take from a snapshot checkout: regular files (a link is not one) with a published name, one level of
 *  folders deep, a left-out wallet's own file dropped. → relative names, sorted */
export function pick(dir, excluded) {
  const out = [];
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (!rel && e.name !== '.git') walk(r); continue; }
      if (!e.isFile() || !NAME.test(r)) continue;
      const m = /^bettors\/(0x[0-9a-f]{40})\.json$/.exec(r);
      if (m && excluded && excluded.has(m[1])) continue;
      out.push(r);
    }
  };
  walk('');
  return out.sort();
}

const iso = (t) => { try { return new Date(t).toISOString().slice(0, 16) + 'Z'; } catch (_) { return 'no date'; } };
const rows = (x) => (Array.isArray(x) ? x.filter(Boolean) : []);
/** A snapshot's size, from its predict.json: { builtAt, predictions, bettors, parts }. parts: its lists and records, which
 *  every build writes; a single value (when the claims were read) is left out by a build whose read of that failed, and
 *  such a snapshot is good */
const countsOf = (p) => ({ builtAt: Number(p.builtAt) || 0, predictions: Number(p.predictions) || 0, bettors: rows(p.agg && p.agg.bettors).length, parts: Object.entries((p && p.agg) || {}).filter(([, v]) => v && typeof v === 'object').map(([k]) => k) });
/** The files a snapshot's own lists name and it does not hold, in words: a wallet's or a question's page would find nothing,
 *  a slip's link neither. main: its four parts, parsed, by name; have: its files' names in lower case. No address in the
 *  words: the run's log is public */
function lacking(main, have) {
  const p = main['predict.json'], q = main[p.questionsFile] || p, ideas = main['predict-ideas.json'] || {}, out = [];
  const need = (what, names) => { const all = new Set(names), gone = Array.from(all).filter((n) => !have.has(n)).length; if (gone) out.push(`${gone} of the ${all.size} ${what} it names`); };
  need('wallet files', rows(p.agg.bettors).concat(rows(p.agg.makers)).map((r) => `bettors/${String(r.address).toLowerCase()}.json`));
  need('question files', rows(q.questionsWithOi).map((x) => `questions/${String(x.id).toLowerCase()}.json`));
  need('slip files', [p.agg.tape, p.agg.bigBets, p.agg.bigWins, ideas.ideas].flatMap(rows).map((x) => String(x.id).toLowerCase()).filter((id) => /^0x[0-9a-f]{64}$/.test(id)).map((id) => `slips/${id.slice(2, 4)}.json`));
  return out;
}

/** What makes a snapshot unfit to deploy, in words (empty: fit). files: [{name, size, text}]; excluded: the left-out
 *  wallets (lower case), named in no file but their own (which pick drops). now: the time its age is judged by (left out:
 *  its age is not judged); last: the last accepted one's countsOf, to compare with; acceptDrop: a step back from it is meant */
export function problems(files, excluded, { now = 0, last = null, acceptDrop = false } = {}) {
  const e = []; let bytes = 0;
  if (files.length > MAX_FILES) e.push(`${files.length} files, more than the ${MAX_FILES} a snapshot may have`);
  let predict = null; const cash = [], main = Object.create(null), have = new Set();
  for (const f of files) {
    bytes += f.size;
    if (f.size > MAX_FILE) { e.push(`${f.name} is over 25 MB`); continue; }
    let j; try { j = JSON.parse(f.text); } catch (err) { e.push(`${f.name} is not JSON (${err.message})`); continue; }
    if (f.name === 'predict.json') predict = j;
    have.add(f.name.toLowerCase()); if (PARTS.includes(f.name)) main[f.name] = j || {};
    // a bettor file's USDe transfers name the other address of each (the builder blanks a left-out one: publicCash)
    if (/^bettors\//.test(f.name) && j && j.cash && Array.isArray(j.cash.xf)) cash.push(JSON.stringify(j.cash.xf).toLowerCase());
  }
  // the message names neither the wallet nor the file: the run's log is public
  if (excluded && excluded.size && (files.some((f) => !/^bettors\//.test(f.name) && Array.from(excluded).some((a) => f.text.toLowerCase().includes(a))) || cash.some((t) => Array.from(excluded).some((a) => t.includes(a))))) e.push('it was built with an older wallet list than the site\'s: update the snapshot machine (update.sh)');
  if (bytes > MAX_BYTES) e.push(`${(bytes / 1e6).toFixed(0)} MB in all, more than the ${MAX_BYTES / 1e6} MB a snapshot may have`);
  const st = files.find((f) => f.name === 'predict-status.json'); let stAt = 0; try { stAt = st ? Number(JSON.parse(st.text).builtAt) : 0; } catch (_) {}
  if (!(stAt > 0)) e.push('no predict-status.json with a build time (the pages and the health check read the snapshot\'s age there)');
  if (!predict) { if (!files.some((f) => f.name === 'predict.json')) e.push('no predict.json'); }
  else if (!predict.agg || !(predict.predictions > 0)) e.push('predict.json holds no Predict data' + (predict.error ? ` (its build failed: ${String(predict.error).split('\n')[0].slice(0, 200)})` : ''));
  else if (predict.questionsFile && !predict.questionsWithOi && !files.some((f) => f.name === predict.questionsFile)) e.push(`predict.json names ${String(predict.questionsFile).slice(0, 80)}, which the snapshot lacks (the Questions page would list none)`);
  else {
    for (const what of lacking(main, have)) e.push(`it lacks ${what}`);
    const n = countsOf(predict), meant = ' (if that is meant, run the workflow once by hand with accept_drop ticked)';
    if (last && !acceptDrop && stAt > 0 && stAt < last.builtAt) e.push(`built ${iso(stAt)}, before the last accepted one (${iso(last.builtAt)})${meant}`);
    // its shape: a damaged one would break a page or leave it empty, and the check of every page then stops the whole run
    if (last && !acceptDrop) {
      const gone = (last.parts || []).filter((k) => predict.agg[k] == null); if (gone.length) e.push(`predict.json has no ${gone.slice(0, 5).join(', ')}, which the last accepted one had${meant}`);
      if (predict.questionsFile && !rows((main[predict.questionsFile] || {}).questionsWithOi).length) e.push(`its questions file lists no question${meant}`);
    }
    const empty = files.filter((f) => f.name.includes('/') && f.text.length < 10).length; if (empty) e.push(`${empty} of its wallet, question and slip files hold nothing`);
    if (last && !acceptDrop) for (const k of ['predictions', 'bettors']) if (n[k] < last[k] * (1 - DROP_MAX)) e.push(`${n[k]} ${k}, where the last accepted one had ${last[k]}${meant}`);
  }
  if (PARTS.some((n) => main[n] && main[n].health && main[n].health.complete === false)) e.push('it says it is incomplete: its build read fewer predictions than the API counts');
  const built = PARTS.filter((n) => main[n] && main[n].builtAt != null).map((n) => [n, Number(main[n].builtAt)]);
  if (new Set(built.map((x) => x[1])).size > 1) e.push('its parts were built at different times: ' + built.map(([n, t]) => `${n} ${iso(t)}`).join(', '));
  if (now && stAt - now > AHEAD_MAX) e.push(`built ${iso(stAt)}, which is still to come: the clock of the machine that built it is wrong`);
  else if (now && stAt > 0 && now - stAt > MAX_AGE) e.push(`built ${((now - stAt) / 86400000).toFixed(1)} days ago: none over ${MAX_AGE / 86400000} days old is taken`);
  return e;
}

/** How near a snapshot is to each limit: [{ what, share }], share being the part of it used */
export function usage(files) {
  const bytes = files.reduce((a, f) => a + f.size, 0), largest = files.reduce((a, f) => Math.max(a, f.size), 0), mb = (x) => (x / 1e6).toFixed(1);
  return [
    { what: `${files.length} of ${MAX_FILES} files`, share: files.length / MAX_FILES },
    { what: `${mb(bytes)} of ${mb(MAX_BYTES)} MB`, share: bytes / MAX_BYTES },
    { what: `${mb(largest)} of ${mb(MAX_FILE)} MB in one file`, share: largest / MAX_FILE },
  ];
}

/** The left-out wallets: the site's own list, js/util.js run in a sandbox with the shims the builders use (read as text, a
 *  bracket in a comment would have cut the list short without a word) */
export function excludedWallets() {
  const box = { console, EventTarget, Event, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, URL, URLSearchParams, TextEncoder, TextDecoder, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } }; box.window = box;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'js/util.js'), 'utf8'), box, { filename: 'js/util.js' });
  const set = box.MD && box.MD.util && box.MD.util.EXCLUDED;
  if (!set || typeof set.has !== 'function') throw new Error('js/util.js: U.EXCLUDED not found');
  return new Set(Array.from(set, (a) => String(a).toLowerCase()));
}

// what may quote the snapshot goes out as one line: in the log a line starting with "::" is a command to GitHub, in the
// outputs file another line is another output
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 300);
/** An output of this step, for the workflow (none in a local run); without it the deploy still goes on */
const output = (name, value) => { if (process.env.GITHUB_OUTPUT) try { fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`); } catch (e) { console.log(`::warning::the step's output ${name} was not written: ${oneLine(e.message)}`); } };

async function main(argv) {
  const at = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
  const from = path.resolve(at('--from', '.snap-repo')), to = path.resolve(at('--to', 'data')), kept = argv.includes('--accepted') ? path.resolve(at('--accepted')) : null;
  const excluded = excludedWallets(), now = Date.now(), acceptDrop = process.env.ACCEPT_DROP === 'true';
  const load = (dir) => pick(dir, excluded).map((name) => { const p = path.join(dir, name); return { name, size: fs.statSync(p).size, text: fs.readFileSync(p, 'utf8') }; });
  const save = (list, dir) => { for (const f of list) { const p = path.join(dir, f.name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, f.text); } };
  let last = null;   // what the last accepted snapshot counts
  if (kept) try { last = countsOf(JSON.parse(fs.readFileSync(path.join(kept, 'predict.json'), 'utf8'))); } catch (_) { console.log('no accepted Predict snapshot from an earlier run'); }
  let files, bad;
  if (!fs.existsSync(from)) bad = ['its repository, MeridianData-snapshots, could not be read: see on GitHub that it is still there and public; if it is, there is nothing to do'];
  else try { files = load(from); bad = problems(files, excluded, { now, last, acceptDrop }); } catch (e) { bad = [`it could not be read (${e.message})`]; }
  const refused = bad.length > 0;
  if (refused) {
    // the copy has to pass the same rules, its age apart: they may have changed since it was accepted, or the cache have come
    // back in part
    files = null; let why = 'none is kept';
    if (last) try { const copy = load(kept), wrong = problems(copy, excluded); if (wrong.length) why = wrong[0]; else files = copy; } catch (e) { why = e.message; }
    for (const b of bad) console.error(`::${files ? 'warning' : 'error'}::Predict snapshot refused: ${oneLine(b)}`);
    if (!files) { console.error(`::error::and no earlier accepted Predict snapshot can go out instead (${oneLine(why)}): nothing is deployed`); process.exit(1); }
    const which = `built ${iso(last.builtAt)}, ${((now - last.builtAt) / 3600000).toFixed(1)} h ago`;
    console.log(`::warning::the last accepted Predict snapshot goes out again (${which})`);
    output('refused', `${bad.slice(0, 4).map(oneLine).join('; ')}${bad.length > 4 ? `; and ${bad.length - 4} more` : ''} (the one published was ${which})`);
  }
  save(files, to);
  const n = (dir) => files.filter((f) => f.name.startsWith(dir + '/')).length;
  const { builtAt } = countsOf(JSON.parse(files.find((f) => f.name === 'predict-status.json').text)), used = usage(files);
  console.log(`Predict snapshot: ${files.length} files (${n('bettors')} wallet, ${n('questions')} question, ${n('slips')} slip files), ${(files.reduce((a, f) => a + f.size, 0) / 1e6).toFixed(1)} MB, built ${((now - builtAt) / 60000).toFixed(0)} min ago`);
  console.log('of its limits: ' + used.map((u) => `${u.what} (${Math.round(u.share * 100)} %)`).join(', '));
  for (const u of used) if (u.share >= NEAR) console.log(`::warning::the Predict snapshot has reached ${Math.round(u.share * 100)} % of a limit (${u.what}); past it, every new one is refused (scripts/check-snapshot.mjs)`);
  // the copy for the runs to come, renewed about every hour: the workflow's cache takes it when `keep` says so
  if (kept && !refused && (!last || acceptDrop || builtAt - last.builtAt >= KEEP_EVERY)) {
    try { fs.rmSync(kept, { recursive: true, force: true }); save(files, kept); output('keep', 'true'); } catch (e) { console.log(`::warning::the accepted snapshot was not kept for later runs: ${oneLine(e.message)}`); }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch((e) => { console.error(`::error::${e.message}`); process.exit(1); });
