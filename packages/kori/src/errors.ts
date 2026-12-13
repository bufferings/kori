/** A misuse of the framework (sealed chain, unattached step, wrong return value). */
export class KoriError extends Error {
  override name = 'KoriError';
}

/** Throw anywhere in a request. Unless an onError answers first, becomes `{ error: message, ...details }` with this status. */
export class HttpError extends Error {
  override name = 'HttpError';
  readonly status: number;
  readonly details?: Record<string, unknown>;
  constructor(status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

/** One validation problem, as a validator reports it (path: where in the value, e.g. ['items', 0, 'id']). */
export type KoriValidationIssue = { readonly message: string; readonly path?: readonly (string | number)[] };

/** Thrown when requestSchema validation fails. Unless an onError answers first, becomes 400 `{ error, in, issues }`. */
export class KoriValidationError extends HttpError {
  override name = 'KoriValidationError';
  readonly in: 'body' | 'query' | 'params';
  readonly issues: readonly KoriValidationIssue[];
  constructor(where: 'body' | 'query' | 'params', issues: readonly KoriValidationIssue[]) {
    super(400, `Invalid ${where}`, { in: where, issues });
    this.in = where;
    this.issues = issues;
  }
}
