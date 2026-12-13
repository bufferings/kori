import { type HttpStatusCode } from '../http/index.js';
import { type KoriLogger } from '../logging/index.js';

/**
 * Error type of a built-in error response.
 */
export type KoriErrorType =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'METHOD_NOT_ALLOWED'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'TIMEOUT'
  | 'INTERNAL_SERVER_ERROR';

/**
 * Information passed to the error body formatter.
 *
 * Describes one built-in error response: a `ctx.res` error helper
 * (badRequest(), notFound(), ...), the default request validation failure
 * (400/415), an unhandled error (500), an unmatched route (404), or a
 * response validation failure (500).
 */
export type KoriErrorBodyInfo = {
  /** HTTP status code of the error response */
  status: HttpStatusCode;
  /**
   * Error type, for example 'NOT_FOUND'. A `type` field passed to the helper
   * replaces it, as it does in the default body.
   */
  type: KoriErrorType | (string & {});
  /** Error message: the one passed to the helper, or the default for the type */
  message: string;
  /** Application-specific error code passed to the helper, if any */
  code?: string;
  /** Error details passed to the helper, if any */
  details?: unknown;
  /** Any other field passed to the helper */
  [key: string]: unknown;
};

/**
 * Builds the JSON body of every built-in error response.
 *
 * Set it once with `createKori({ errorBody })`. It must be synchronous. If it
 * throws, returns `undefined`, or returns a Promise, Kori logs the problem and
 * sends the default body `{ error: { type, message, ...extra } }` instead.
 *
 * @example
 * ```typescript
 * const app = createKori({
 *   errorBody: ({ type, message, code }) => ({ error: { code: code ?? type, message } }),
 * });
 * ```
 */
export type KoriErrorBodyFormatter = (info: KoriErrorBodyInfo) => unknown;

/**
 * Builds an error body that is always usable: never throws, never returns
 * undefined or a Promise.
 *
 * @packageInternal
 */
export type KoriErrorBodyBuilder = (info: KoriErrorBodyInfo, callerFields?: Record<string, unknown>) => unknown;

/**
 * Builds the default error body `{ error: { type, message, ...extra } }`.
 *
 * @packageInternal
 *
 * @param info - Error body information
 * @param callerFields - Extra fields exactly as the caller passed them. When
 *   given, they are used as `extra`, so a caller field named `status` is kept
 *   in the default body even though `info.status` is the status actually sent.
 */
export function buildDefaultErrorBody(info: KoriErrorBodyInfo, callerFields?: Record<string, unknown>): unknown {
  const { status: _status, type, message, ...extra } = info;
  return { error: { type, message, ...(callerFields ?? extra) } };
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * Wraps an error body formatter so that a broken formatter never breaks an
 * error response: when it throws, returns undefined, or returns a Promise,
 * the problem is logged at error level and the default body is used.
 *
 * @packageInternal
 *
 * @param options.formatter - Application formatter (optional)
 * @param options.logger - Logger used to report formatter problems
 * @returns Error body builder
 */
export function createKoriErrorBodyBuilder(options: {
  formatter?: KoriErrorBodyFormatter;
  logger?: KoriLogger;
}): KoriErrorBodyBuilder {
  const { formatter, logger } = options;
  if (!formatter) {
    return buildDefaultErrorBody;
  }

  return (info, callerFields) => {
    let body: unknown;
    let thenable: boolean;
    try {
      body = formatter(info);
      // Inspecting `then` can itself throw (a getter), so it is guarded too.
      thenable = isThenable(body);
    } catch (err) {
      logger?.error('errorBody formatter threw; sending the default error body', {
        type: 'error-body',
        status: info.status,
        errorType: info.type,
        err: logger.serializeError(err),
      });
      return buildDefaultErrorBody(info, callerFields);
    }

    if (body === undefined) {
      logger?.error('errorBody formatter returned undefined; sending the default error body', {
        type: 'error-body',
        status: info.status,
        errorType: info.type,
      });
      return buildDefaultErrorBody(info, callerFields);
    }

    if (thenable) {
      // Avoid an unhandled rejection from an async formatter.
      try {
        (body as PromiseLike<unknown>).then(undefined, () => undefined);
      } catch {
        // ignore: a broken thenable must not break the error response
      }
      logger?.error('errorBody formatter returned a Promise; it must be synchronous. Sending the default error body', {
        type: 'error-body',
        status: info.status,
        errorType: info.type,
      });
      return buildDefaultErrorBody(info, callerFields);
    }

    return body;
  };
}
