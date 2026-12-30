// The usual report of node --test (spec) for the deploy's log, without a line that GitHub would take for a command (.github/workflows/pages.yml): a
// test that fails prints what the script it tested had said, and "::error::…" at the start of a line, behind white space too, or the older "##[error]…"
// anywhere in one would be an alarm on the run's page that nobody has raised. They get a blank in between.
import { pipeline } from 'node:stream';
import { spec } from 'node:test/reporters';

export default async function* (events) {
  // (it comes in pieces that end anywhere: the last character of one gets its blank as well where the next piece could make it a command)
  for await (const s of pipeline(events, new spec(), () => {})) yield String(s).replace(/^((?:[^\S\r\n\u2028\u2029]|\x85)*):(?=:|(?![\s\S]))/gm, '$1: ').replace(/#(?=\[|(?![\s\S]))/g, '# ');
}
