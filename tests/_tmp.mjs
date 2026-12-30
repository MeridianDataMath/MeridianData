// A folder for the files a test writes, among the computer's temporary ones and named after the test file. It goes when the test that asked for it is
// through, passed or not (asked for outside a test: with the last one). What stays behind on the computer of whoever runs them adds up. That it cannot
// go at once (Windows, where a virus scanner reads in it) says nothing about the test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

export const tmp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), path.basename(process.argv[1] || 'test', '.test.mjs') + '-'));
  after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch (_) {} }); return dir;
};
