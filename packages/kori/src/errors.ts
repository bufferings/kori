/** A misuse of the framework (sealed chain, unattached step, wrong return value). */
export class KoriError extends Error {
  override name = 'KoriError';
}

/** Throw anywhere in a request. Unless an onError answers first, becomes `{ error: message, ...details }` with this status. */
export class HttpError extends Error {
  override name = 'HttpError';
  constructor(
    readonly status: number,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** Thrown when requestSchema validation fails. Unless an onError answers first, becomes 400 `{ error, in, issues }`. */
export class KoriValidationError extends HttpError {
  override name = 'KoriValidationError';
  readonly in: 'body' | 'query' | 'params';
  readonly issues: readonly { readonly message: string }[];
  constructor(where: 'body' | 'query' | 'params', issues: readonly { readonly message: string }[]) {
    super(400, `Invalid ${where}`, { in: where, issues });
    this.in = where;
    this.issues = issues;
  }
}
