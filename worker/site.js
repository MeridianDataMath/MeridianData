/**
 * The site's Worker (wrangler.jsonc) is asked only for what has no file. Every page, script and data file is served by
 * Cloudflare straight from the deploy's files and never runs this, so it costs nothing on a normal visit.
 *
 * A file that is not there is a 404 nobody keeps. Before, it was answered with the site's page, status 200, under that
 * file's own rule in _headers: a script asked for while a deploy was still spreading over Cloudflare's network came back as
 * HTML, and the browser kept it as that script for a year.
 * The address of a page is answered with the site's page, as before. (A browser that opens one gets it without this
 * script, see not_found_handling in wrangler.jsonc; link previews, search engines and curl come through here.)
 */
const FILE = /^\/(?:js|css|vendor|assets|data|cards)\/|\.[a-z0-9]{1,11}$/i;

const say = (status, text, headers) => new Response(text + '\n', {
  status, headers: Object.assign({ 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, headers),
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET' && request.method !== 'HEAD') return say(405, 'Method not allowed', { allow: 'GET, HEAD' });
    if (FILE.test(url.pathname)) return say(404, 'Not found');
    // asked for as "/": the assets answer an address they do not have with the page as well, but under that address's headers
    return env.ASSETS.fetch(new Request(new URL('/', url), request));
  },
};
