// A program that answers as Chrome's developer tools do, in place of the Chrome that scripts/check-pages.mjs starts: once this file is
// imported (or given to node with --import), whatever is started is this file. `plans` says what the next ones do, one after the other, and
// the last one goes for all that follow (for a program of its own: CHROME_PLANS): { broken: an address whose page lacks a script, at:
// 'exit' (it ends at once), 'silent' (it never says where it answers) or 'deaf' (nobody answers there), stays: true (it does not close when
// it is asked to), on: [a method, which call of it], then: 'exit', 'cut' (its line is gone, not the program),
// 'refuse' or 'twice' (it answers, and once more) }
import cp from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url), itself = process.argv[1] && path.resolve(process.argv[1]) === here;
export const plans = JSON.parse(process.env.CHROME_PLANS || '[]'), started = [];
if (!itself) {
  const spawn = cp.spawn; cp.spawn = (chrome, args, opts) => { const child = spawn(process.execPath, [here, JSON.stringify((plans.length > 1 ? plans.shift() : plans[0]) || {}), ...args], opts); started.push({ child, args }); return child; };
  syncBuiltinESMExports();
} else {
  const plan = JSON.parse(process.argv[2]), times = {}; let n = 0; if (plan.at === 'exit') process.exit(1); setTimeout(() => process.exit(9), 60000);   // (should nobody end it)
  const server = http.createServer().on('upgrade', (req, socket) => {
    if (plan.at === 'deaf') return; socket.on('error', () => {});
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
    const say = (o) => { const d = Buffer.from(JSON.stringify(o)); socket.write(Buffer.concat([Buffer.from(d.length < 126 ? [0x81, d.length] : [0x81, 126, d.length >> 8, d.length & 255]), d])); };
    const hear = ({ id, method, params: p = {}, sessionId }) => {
      times[method] = (times[method] || 0) + 1; let again = false;
      if (plan.on && plan.on[0] === method && plan.on[1] === times[method]) { if (plan.then === 'exit') process.exit(1); if (plan.then === 'cut') return socket.destroy(); again = plan.then === 'twice'; if (!again) return say({ id, error: { message: 'No target with given id found' } }); }
      if (method === 'Browser.close') { if (!plan.stays) process.exit(0); return; }
      if (method === 'Page.navigate' && plan.broken && p.url.endsWith(plan.broken)) say({ method: 'Network.responseReceived', sessionId, params: { response: { status: 404, url: new URL(p.url).origin + '/js/a.js' } } });
      const answer = { id, sessionId, result: { 'Target.createBrowserContext': { browserContextId: String(++n) }, 'Target.createTarget': { targetId: p.browserContextId }, 'Target.attachToTarget': { sessionId: p.targetId }, 'Runtime.evaluate': { result: { value: [500, false, false] } } }[method] || {} }; say(answer); if (again) say(answer);
    };
    // one frame after the other: the length, the mask, the text
    let buf = Buffer.alloc(0); socket.on('data', (d) => {
      for (buf = Buffer.concat([buf, d]); buf.length > 1;) {
        const short = buf[1] & 127, at = short < 126 ? 2 : short === 126 ? 4 : 10; if (buf.length < at + 4) return; const len = short < 126 ? short : short === 126 ? buf.readUInt16BE(2) : Number(buf.readBigUInt64BE(2)), end = at + 4 + len; if (buf.length < end) return;
        const text = buf.subarray(at + 4, end).map((x, i) => x ^ buf[at + (i & 3)]), op = buf[0] & 15; buf = buf.subarray(end); if (op === 1) hear(JSON.parse(Buffer.from(text).toString('utf8')));
      }
    });
  });
  server.listen(0, '127.0.0.1', () => { if (plan.at !== 'silent') process.stderr.write(`\nDevTools listening on ws://127.0.0.1:${server.address().port}/devtools/browser/x\n`); });
}
