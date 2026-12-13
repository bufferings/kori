// CORS as a request wrapper: preflights are answered before any route runs; other responses get the headers.
// Web standards only: no Node import.
import { type WrapRequest } from '@korix/kori';

export type CorsOptions = {
  /**
   * Allowed origins: '*' (default, any origin), one origin, a list (exact match), or a predicate.
   * Configured origins are normalized (scheme and host lowercased, a trailing '/' removed). 'null' matches only when
   * listed. Anything but '*' makes the answer depend on the origin: the request's origin is sent back and
   * `Vary: Origin` set.
   */
  origin?: string | readonly string[] | ((origin: string) => boolean);
  /** Access-Control-Allow-Methods of a preflight. Default GET, HEAD, PUT, PATCH, POST, DELETE. */
  methods?: readonly string[];
  /** Access-Control-Allow-Headers of a preflight. Default: the request's Access-Control-Request-Headers. */
  allowHeaders?: readonly string[];
  /** Access-Control-Expose-Headers of other responses. */
  exposeHeaders?: readonly string[];
  /** Sends Access-Control-Allow-Credentials: true. Needs an `origin` other than '*' (cors() throws otherwise). */
  credentials?: boolean;
  /** Access-Control-Max-Age of a preflight, in seconds. */
  maxAge?: number;
};

const DEFAULT_METHODS = ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE'];

/** Appends `value` to the Vary header unless it is already listed (or Vary is `*`). */
function vary(headers: Headers, value: string) {
  const listed = (headers.get('vary') ?? '').split(',').map((v) => v.trim().toLowerCase());
  if (!listed.includes(value.toLowerCase()) && !listed.includes('*')) {
    headers.append('vary', value);
  }
}

/** As a browser serializes an Origin: lowercase, no trailing '/'. */
const normalize = (o: string) => o.toLowerCase().replace(/\/+$/, '');

function matcher(origin: NonNullable<CorsOptions['origin']>): (o: string) => boolean {
  if (typeof origin === 'function') {
    return origin;
  }
  if (origin === '*') {
    return () => true;
  }
  const list = (typeof origin === 'string' ? [origin] : origin).map(normalize);
  return (o) => list.includes(o);
}

/**
 * A wrapRequest function for `createKori({ wrapRequest: cors() })` (or one element of a wrapRequest array).
 * A preflight (OPTIONS with Origin and Access-Control-Request-Method) is answered 204 here, without running any
 * route. Other requests with an allowed Origin run, then get the CORS headers. A request without Origin is untouched,
 * except for `Vary: Origin` when the answer depends on the origin. Responses with a status below 200 are untouched.
 */
export function cors(options: CorsOptions = {}): WrapRequest {
  const { origin = '*', credentials = false, maxAge } = options;
  if (credentials && origin === '*') {
    throw new TypeError(
      "cors(): credentials: true needs an explicit origin (a string, a list or a predicate), not '*': " +
        'otherwise every site could read credentialed responses',
    );
  }
  const allowed = matcher(origin);
  const methods = (options.methods ?? DEFAULT_METHODS).join(', ');
  const exposed = options.exposeHeaders?.join(', ');
  // whether the answer depends on the request's origin (then it is sent back, with Vary: Origin)
  const reflect = origin !== '*';

  /** The headers every answer to an allowed origin gets. */
  const allow = (headers: Headers, from: string) => {
    headers.set('access-control-allow-origin', reflect ? from : '*');
    if (credentials) {
      headers.set('access-control-allow-credentials', 'true');
    }
  };

  return async (request, run) => {
    const from = request.headers.get('origin');
    if (from === null && !reflect) {
      return run();
    }
    if (from !== null && request.method === 'OPTIONS' && request.headers.has('access-control-request-method')) {
      const headers = new Headers();
      if (reflect) {
        vary(headers, 'Origin');
      }
      if (allowed(from)) {
        allow(headers, from);
        headers.set('access-control-allow-methods', methods);
        const asked = request.headers.get('access-control-request-headers');
        if (options.allowHeaders) {
          headers.set('access-control-allow-headers', options.allowHeaders.join(', '));
        } else if (asked) {
          headers.set('access-control-allow-headers', asked);
          vary(headers, 'Access-Control-Request-Headers');
        }
        if (maxAge !== undefined) {
          headers.set('access-control-max-age', String(maxAge));
        }
      }
      return new Response(null, { status: 204, headers });
    }
    const response = await run();
    if (response.status < 200) {
      return response; // e.g. 101 Switching Protocols: a Response cannot be built with it
    }
    // a copy: the original's headers may be immutable (e.g. a fetch() response)
    const out = new Response(response.body, response);
    if (reflect) {
      vary(out.headers, 'Origin');
    }
    if (from !== null && allowed(from)) {
      allow(out.headers, from);
      if (exposed) {
        out.headers.set('access-control-expose-headers', exposed);
      }
    }
    return out;
  };
}
