// A reporter for node --test, beside the usual one (.github/workflows/pages.yml): the first three tests that failed are notes on the run's page at GitHub
// too, with their file, the lines there and what was wrong. The log says all of it, but opens only for those who are signed in there.
import path from 'node:path';

const MOST = 3;   // (GitHub shows ten warnings of a step: those of both tries have room)
/** In one line, as GitHub's runner reads it, and without the address of a wallet */
const words = (s) => String(s).replace(/0x[0-9a-f]{40,}/gi, '0x…').replace(/\s+/g, ' ').trim().slice(0, 600).replace(/%/g, '%25');
export default async function* (events) {
  const said = new Map(), name = (f) => path.basename(String(f)), smaller = process.env.MD_SCRIPTS ? ' (on the smaller files)' : ''; let n = 0;   // (what a file printed about an error last, by its name)
  // (whatever goes wrong here is no end of the run: without the usual reporter's part the log would name nothing)
  for await (const { type, data } of events) try {
    if (/^test:(?:stderr|diagnostic)$/.test(type) && data.file && /^(?:\w*Error\b|Error: )/.test(data.message)) said.set(name(data.file), data.message);
    const e = type === 'test:fail' && data.todo === undefined && data.skip === undefined && data.details && data.details.error; if (!e || e.failureType === 'subtestsFailed' || ++n > MOST) continue;   // (a test around one that failed says nothing new)
    // a file that ended by itself (what it imports is not there, an error after its tests) has the reason in what it printed
    const file = name(data.file), whole = name(data.name) === file, end = e.exitCode ?? e.signal, why = whole && end != null ? `it ended with ${end}${said.has(file) ? `: ${said.get(file)}` : ''}` : (e.cause && e.cause.message) || e.message;
    const lines = whole && end != null ? [] : [...new Set([...String(e.cause && e.cause.stack).matchAll(/(?<![\w.-])([\w.-]+):(\d+):\d+\)?$/gm)].filter((m) => m[1] === file).map((m) => m[2]))];
    yield `::warning title=A test failed::tests/${file}${lines.length ? ` line ${lines.join(', ')}` : ''}${smaller}: ${words(whole ? why : `${data.name}: ${why}`)}\n`;
  } catch (_) { if (type === 'test:fail') yield '::warning title=A test failed::which one, says the log alone (its note could not be written)\n'; }
  if (n > MOST) yield `::warning title=A test failed::and ${n - MOST} more\n`;
}
