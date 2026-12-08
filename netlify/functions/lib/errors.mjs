/* ============================================================
   Exile Cheats — server errors.
   Every failure a customer can see is an ApiError: a code from the
   contract, a plain-English message that is safe to show, and the
   HTTP status that goes with the code.
   ============================================================ */

export const STATUS = Object.freeze({
  'not-configured': 503,
  unauthenticated: 401,
  unverified: 403,
  forbidden: 403,
  invalid: 400,
  'not-found': 404,
  conflict: 409,
  'rate-limited': 429,
  'out-of-stock': 409,
  upstream: 502,
  // Not in the contract's list: an unexpected fault on our side.
  internal: 500
});

export class ApiError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status || STATUS[code] || 500;
  }
}

export const fail = (code, message, status) => { throw new ApiError(code, message, status); };

export const notConfigured = (message = "This part of the site isn't set up yet.") =>
  new ApiError('not-configured', message);

export const isApiError = (e, code) => e instanceof ApiError && (!code || e.code === code);
