// A folder for the files a test writes, among the computer's temporary ones and named after the test file. tmp() is for the test that asks: it goes when
// that one is through, passed or not. tmpOfFile() is for all of a file, asked for at its top: it goes when the file's process ends, and with it what a test
// left behind that ended the process. (With tmp() there, Node waits for a test that may not come, and ends without a word more when the file breaks.)
// What stays behind on the computer of whoever runs them adds up. That a folder cannot go (Windows, where a virus scanner reads in it) says nothing
// about the test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

const left = new Set(), clear = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); left.delete(dir); } catch (_) {} };
process.on('exit', () => { for (const dir of left) clear(dir); });
export const tmpOfFile = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), path.basename(process.argv[1] || 'test', '.test.mjs') + '-')); left.add(dir); return dir; };
export const tmp = () => { const dir = tmpOfFile(); after(() => clear(dir)); return dir; };
