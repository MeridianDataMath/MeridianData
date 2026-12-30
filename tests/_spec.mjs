// The usual report of node --test (spec) for the deploy's log, without a line that GitHub would take for a command (.github/workflows/pages.yml): a
// test that fails prints what the script it tested had said, and "::error::…" at the start of a line, behind spaces too, would be an alarm on the
// run's page that nobody has raised.
import { pipeline } from 'node:stream';
import { spec } from 'node:test/reporters';

export default async function* (events) {
  for await (const s of pipeline(events, new spec(), () => {})) yield String(s).replace(/^([^\S\n]*)::/gm, '$1: :');
}
