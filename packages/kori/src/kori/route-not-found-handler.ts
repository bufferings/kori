import { createKoriResponse, type KoriErrorBodyBuilder } from '../context/index.js';
import { type MaybePromise } from '../util/index.js';

/**
 * Handler function for processing requests that don't match any registered routes.
 *
 * @param req - The unmatched HTTP request
 * @returns Response for the unmatched request
 */
export type KoriRouteNotFoundHandler = (req: Request) => MaybePromise<Response>;

/**
 * Creates the default route not found handler: a JSON 404 built like
 * `ctx.res.notFound()`, so it uses the instance's error body.
 *
 * @packageInternal
 *
 * @param options.buildErrorBody - Builds the error body (defaults to `{ error: { type, message } }`)
 */
export function createDefaultRouteNotFoundHandler(options?: {
  buildErrorBody?: KoriErrorBodyBuilder;
}): KoriRouteNotFoundHandler {
  const buildErrorBody = options?.buildErrorBody;
  return (_req: Request) => createKoriResponse({ buildErrorBody }).notFound().build();
}
