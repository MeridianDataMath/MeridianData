/* MeridianDataHub — the timer that keeps the site's data fresh.
   At :14 and :44 (wrangler.jsonc), just after the snapshot machine publishes the Predict snapshot (:09 and :39), it starts
   the site's "Snapshot & deploy" workflow on GitHub (workflow_dispatch). GitHub starts a dispatched run at once, while its
   own schedule drops most runs under load (October 2026).
   DISPATCH_TOKEN: a fine-grained GitHub token for MeridianData with Actions read and write only, set as this Worker's
   secret in the Cloudflare dashboard (Settings → Variables and Secrets). The Worker has no route and no workers.dev
   address: nothing can call it from outside.
   NTFY_TOPIC (optional, a secret set there too): a refused dispatch is also pushed to this ntfy topic, about twice a day
   while it lasts. Without it the refusal is only in the Worker's logs, and the health job of GitHub's own backup runs tells
   it when one of those starts. The same topic hears that the token is about to end, from 14 days before. */
const REPO = 'MeridianDataMath/MeridianData', WORKFLOW = '/actions/workflows/pages.yml';

/** One request to GitHub about the workflow → { ok, status, text, ends }; status 0: no answer within 20 seconds; ends: the day
 *  on which the token stops working, which GitHub names with every answer ('' for one without an end). The API's version is the
 *  one scripts/check-sources.mjs names (github): GitHub gives a version two years' notice, then refuses it */
const gh = async (env, path, method, body) => {
  try {
    const res = await fetch('https://api.github.com/repos/' + REPO + WORKFLOW + path, {
      method,
      headers: { authorization: 'Bearer ' + env.DISPATCH_TOKEN, accept: 'application/vnd.github+json', 'x-github-api-version': '2026-03-10', 'user-agent': 'meridiandatahub-cron', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    return { ok: res.status === 204 || res.status === 200, status: res.status, text: await res.text(), ends: (res.headers.get('github-authentication-token-expiration') || '').slice(0, 10) };
  } catch (e) { return { ok: false, status: 0, text: String((e && e.message) || e) }; }
};

const topicOf = (env) => 'https://ntfy.sh/' + encodeURIComponent(env.NTFY_TOPIC);
/** One message to the ntfy topic, when the Worker has one. Whoever knows a topic's name can read it: nothing private goes there */
async function push(env, title, text) {
  if (!env.NTFY_TOPIC) return;
  try {
    const res = await fetch(topicOf(env), { method: 'POST', headers: { Title: title, Tags: 'warning' }, body: text, signal: AbortSignal.timeout(15000) });
    console.log('ntfy: HTTP ' + res.status);
  } catch (e) { console.log('ntfy did not take the message: ' + e.message); }
}

/** The token still works but ends soon: told 14 and 7 days before and daily from the third, by the run at 12:14 UTC alone, as
 *  the Worker keeps nothing between its runs */
const SOON = [14, 7, 3, 2, 1, 0];
async function ending(event, env, ends) {
  const at = new Date(event.scheduledTime || Date.now()), left = Math.round((Date.parse(ends) - Date.parse(at.toISOString().slice(0, 10))) / 86400000);
  if (!(left <= SOON[0])) return;   // (also without a day)
  console.log('the GitHub token ends on ' + ends + ', ' + left + ' days from now');
  if (SOON.includes(left) && at.getUTCHours() === 12 && at.getUTCMinutes() < 30) await push(env, 'MeridianDataHub: the timer\'s GitHub token ends soon', 'The GitHub token with which the timer starts the deploys ends on ' + ends + (left ? ', in ' + left + (left > 1 ? ' days' : ' day') : ', today') + '. After that the site\'s data stand still, but for the few runs GitHub starts itself. Make a new one on GitHub (fine-grained, for MeridianData only, Actions: read and write) and put it in the place of the old one: in the settings of the Worker meridiandatahub-cron on Cloudflare, DISPATCH_TOKEN, type Secret (not Text).');
}

const TITLE = 'MeridianDataHub: the timer cannot start the deploy', TELL_EVERY = 11 * 3600;
/** Pushes `why`, which holds nothing GitHub answered but the status. The brake: the Worker keeps nothing between its runs, but
 *  ntfy keeps a topic's messages for 12 hours, so it stays quiet while one of its own from the last 11 is there. Should the
 *  topic not be readable, only the runs at 0:14, 6:14, 12:14 and 18:14 UTC push */
async function tell(event, env, why) {
  if (!env.NTFY_TOPIC) return;
  const at = new Date(event.scheduledTime || Date.now());
  let told;
  try {
    const res = await fetch(topicOf(env) + '/json?poll=1&since=' + (Math.floor(at / 1000) - TELL_EVERY), { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    told = (await res.text()).includes(JSON.stringify(TITLE));
  } catch (e) { console.log('ntfy: the topic was not read (' + e.message + ')'); told = at.getUTCHours() % 6 !== 0 || at.getUTCMinutes() >= 30; }
  if (!told) await push(env, TITLE, why + ' The site keeps the data it has until this is put right.');
}

export default {
  async scheduled(event, env) {
    if (!env.DISPATCH_TOKEN) {
      console.log('no DISPATCH_TOKEN: add it in the dashboard (Settings → Variables and Secrets)');
      return tell(event, env, 'The timer Worker has no GitHub token (DISPATCH_TOKEN).');
    }
    const dispatch = () => gh(env, '/dispatches', 'POST', { ref: 'main' });
    let res = await dispatch();
    // no answer or an error of GitHub's own: once more after ten seconds
    if (!res.status || res.status >= 500) { await new Promise((r) => setTimeout(r, 10000)); res = await dispatch(); }
    if (!res.ok) {
      // GitHub turns off a public repository's workflow after 60 days without a commit (disabled_inactivity): on again, then
      // once more. One switched off by hand (disabled_manually) stays off: somebody stopped the deploys on purpose
      let state = ''; try { state = JSON.parse((await gh(env, '', 'GET')).text).state || ''; } catch (_) {}
      if (state === 'disabled_inactivity') {
        const on = await gh(env, '/enable', 'PUT');
        console.log('the workflow was off after 60 days without a commit; switched on again: HTTP ' + on.status);
        res = await dispatch();
      } else if (/^disabled/.test(state)) {
        console.log('no deploy: the workflow is switched off on GitHub (' + state + ') and stays off; its Actions page switches it on again');
        return tell(event, env, 'The deploy workflow is switched off on GitHub (' + state.replace(/[^a-z_]/g, '') + ') and stays off until it is switched on there.');
      }
    }
    if (res.ok) { console.log('deploy started'); return ending(event, env, res.ends); }
    console.log('dispatch refused: ' + (res.status ? 'HTTP ' + res.status : 'no answer') + ' ' + res.text.slice(0, 300));
    await tell(event, env, res.status ? 'GitHub refused to start the deploy: HTTP ' + res.status + (res.status === 401 ? ' (the token has expired or was revoked).' : '.') : 'GitHub did not answer.');
  },
};
