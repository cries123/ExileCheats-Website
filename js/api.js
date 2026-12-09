/* ============================================================
   Exile Cheats — calls to the site's own server (/api/*).
   api('me') resolves to the endpoint's answer, or throws an
   ApiError whose message is fit to show a customer.
   In preview mode (localhost with ?preview=1) nothing is sent:
   the answers come from js/api-preview.js.
   ============================================================ */
import { isPreview, getIdToken } from './forum-data.js';

export class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

const NOT_SWITCHED_ON = 'This isn’t switched on yet. Try again later.';

export async function api(name, body = {}) {
  if (isPreview) {
    const { previewApi } = await import('./api-preview.js');
    return previewApi(name, body);
  }

  const headers = { 'Content-Type': 'application/json' };
  const token = await getIdToken();
  if (token) headers.Authorization = 'Bearer ' + token;

  let response;
  try {
    response = await fetch('/api/' + name, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch (e) {
    throw new ApiError('network', 'No connection. Check your internet and try again.');
  }

  // Our endpoints always answer JSON with an `ok` flag. Anything else (the host's
  // HTML "not found" page, for instance) means the endpoint isn't deployed yet.
  let data;
  try {
    data = await response.json();
  } catch (e) {
    throw new ApiError('not-configured', NOT_SWITCHED_ON);
  }
  if (!data || typeof data.ok !== 'boolean') throw new ApiError('not-configured', NOT_SWITCHED_ON);

  if (data.ok) {
    const { ok, ...payload } = data;
    return payload;
  }
  throw new ApiError(data.code || 'unknown', data.message || 'Something went wrong. Try again.');
}
