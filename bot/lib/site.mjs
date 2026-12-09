/* Talks to the website's bot endpoints (/api/chat-bot-event,
   /api/bot-review, /api/bot-settings) with the shared secret.
   Retries network failures and 5xx answers unless told not to. */
const RETRIES = 3;

export async function callSite(path, body, {
  siteUrl, secret, retries = RETRIES, fetchImpl = fetch,
  wait = (ms) => new Promise(r => setTimeout(r, ms))
}) {
  let last = null;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const response = await fetchImpl(`${siteUrl.replace(/\/$/, '')}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-chat-bot-secret': secret },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10000)
      });
      const data = await response.json().catch(() => null);
      if (response.status < 500) return data;
      last = data;
    } catch {
      last = null;
    }
    if (attempt < retries - 1) await wait(1000 * 2 ** attempt);
  }
  return last;
}

/* A site answer → its data, or throws an Error whose message can be shown. */
export function unwrap(result, what = 'The website') {
  if (!result) throw Object.assign(new Error(`${what} couldn't be reached. Try again in a minute.`), { code: 'unreachable' });
  if (result.ok === false) throw Object.assign(new Error(result.message || `${what} refused that.`), { code: result.code || 'refused' });
  return result;
}
