// CORS as a request wrapper: preflights are answered before any route runs; other responses get the headers.
// Web standards only: no Node import.
import { type WrapRequest } from '@korix/kori';

export type CorsOptions = {
  /**
   * Allowed origins: '*' (default, any origin), one origin, a list (exact match), or a predicate.
   * Anything but '*' makes the answer depend on the origin: the request's origin is sent back and `Vary: Origin` set.
   */
  origin?: string | readonly string[] | ((origin: string) => boolean);
  /** Access-Control-Allow-Methods of a preflight. Default GET, HEAD, PUT, PATCH, POST, DELETE. */
  methods?: readonly string[];
  /** Access-Control-Allow-Headers of a preflight. Default: the request's Access-Control-Request-Headers. */
  allowHeaders?: readonly string[];
  /** Access-Control-Expose-Headers of other responses. */
  exposeHeaders?: readonly string[];
  /** Sends Access-Control-Allow-Credentials: true; the request's origin is sent back, never '*'. */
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

function matcher(origin: NonNullable<CorsOptions['origin']>): (o: string) => boolean {
  if (typeof origin === 'function') {
    return origin;
  }
  if (typeof origin === 'string') {
    return (o) => origin === '*' || o === origin;
  }
  return (o) => origin.includes(o);
}

/**
 * A wrapRequest function for `createKori({ wrapRequest: cors() })` (or one element of a wrapRequest array).
 * A preflight (OPTIONS with Origin and Access-Control-Request-Method) is answered 204 here, without running any
 * route. Other requests with an allowed Origin run, then get the CORS headers; requests without Origin are untouched.
 */
export function cors(options: CorsOptions = {}): WrapRequest {
  const { origin = '*', credentials = false, maxAge } = options;
  const allowed = matcher(origin);
  const methods = (options.methods ?? DEFAULT_METHODS).join(', ');
  const exposed = options.exposeHeaders?.join(', ');
  // whether the answer depends on the request's origin (then it is sent back, with Vary: Origin)
  const reflect = credentials || origin !== '*';

  /** The headers every answer to an allowed origin gets. */
  const allow = (headers: Headers, from: string) => {
    headers.set('access-control-allow-origin', reflect ? from : '*');
    if (credentials) {
      headers.set('access-control-allow-credentials', 'true');
    }
  };

  return async (request, run) => {
    const from = request.headers.get('origin');
    if (from === null) {
      return run();
    }
    const ok = allowed(from);
    if (request.method === 'OPTIONS' && request.headers.has('access-control-request-method')) {
      const headers = new Headers();
      if (reflect) {
        vary(headers, 'Origin');
      }
      if (ok) {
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
    // a copy: the original's headers may be immutable (e.g. a fetch() response)
    const out = new Response(response.body, response);
    if (reflect) {
      vary(out.headers, 'Origin');
    }
    if (ok) {
      allow(out.headers, from);
      if (exposed) {
        out.headers.set('access-control-expose-headers', exposed);
      }
    }
    return out;
  };
}
