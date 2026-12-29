/**
 * The site's Worker (wrangler.jsonc) is asked only for what has no file. Every page, script and data file is served by
 * Cloudflare straight from the deploy's files and never runs this, so it costs nothing on a normal visit.
 *
 * A file that is not there is a 404 nobody keeps. Before, it was answered with the site's page, status 200, under that
 * file's own rule in _headers: a script asked for while a deploy was still spreading over Cloudflare's network came back as
 * HTML, and the browser kept it as that script for a year.
 * An address about one account, wallet or slip has no file of its own unless it has a link preview: it is answered with the
 * file of its page (PAGES in scripts/build-pages.mjs), whose first script puts it in order: only the digits of an id may be
 * in capitals, as that script and js/router.js have it. So is a market's that has none, listed since the last deploy or
 * written in capitals (js/pages/market.js sees to both). Any other address is no page: the assets answer it with 404.html
 * and status 404 (not_found_handling in wrangler.jsonc).
 */
const FILE = /^\/(?:js|css|vendor|assets|data|cards)\/|\.[a-z0-9]{1,11}$/i;
const ABOUT = [
  [/^\/(?:a|account)\/0x[0-9a-fA-F]{40}\/?$/, '/account'],
  [/^\/p\/0x[0-9a-fA-F]{40}\/?$/, '/predict/bettor'],
  [/^\/(?:s|predict\/p)\/0x[0-9a-fA-F]{64}\/?$/, '/predict/p'],
  [/^\/market\/[a-zA-Z0-9][\w.-]{0,29}\/?$/, '/market'],
];

const say = (status, text, headers) => new Response(text + '\n', {
  status, headers: Object.assign({ 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, headers),
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET' && request.method !== 'HEAD') return say(405, 'Method not allowed', { allow: 'GET, HEAD' });
    if (FILE.test(url.pathname)) return say(404, 'Not found');
    // (asked for under the page's own address, so that it comes with that one's headers)
    const page = ABOUT.find(([address]) => address.test(url.pathname));
    return env.ASSETS.fetch(page ? new Request(new URL(page[1], url), request) : request);
  },
};
