import {
  type KoriEnvironment,
  type KoriErrorBodyFormatter,
  type KoriRequest,
  type KoriResponse,
} from '../context/index.js';
import { type KoriLoggerFactoryOptions, type KoriLoggerFactory } from '../logging/index.js';
import { type KoriRouteMatcher } from '../route-matcher/index.js';
import {
  type KoriInstanceRequestValidationFailureHandler,
  type KoriInstanceResponseValidationFailureHandler,
} from '../routing/index.js';
import { type MaybePromise } from '../util/index.js';
import { type KoriValidatorBase } from '../validator/index.js';

/**
 * Logger configuration options with mutually exclusive choices.
 *
 * Provides three ways to configure logging: use an existing factory,
 * create a factory from options, or use default configuration
 * (ConsoleReporter with INFO level).
 */
type LoggerConfig =
  /** Use existing logger factory */
  | { loggerFactory: KoriLoggerFactory; loggerOptions?: never }
  /** Create logger factory from options */
  | { loggerFactory?: never; loggerOptions: KoriLoggerFactoryOptions }
  /** Use default logger configuration */
  | { loggerFactory?: never; loggerOptions?: never };

/**
 * What happens when a response does not match its declared response schema
 * and no onResponseValidationFailure handler returns a response.
 *
 * - 'strict': log at error level and answer 500 (`ctx.res.internalError()`,
 *   shaped by `errorBody`) instead of the handler's response.
 * - 'log': log at warn level and send the handler's response unchanged.
 */
export type KoriResponseValidationMode = 'strict' | 'log';

/**
 * Configuration options for creating a new Kori instance.
 *
 * Allows customization of validation, validation failure handling, routing, and logging
 * behavior. All options are optional and have sensible defaults.
 *
 * @template ReqV - Request validation configuration for type-safe request validation
 * @template ResV - Response validation configuration for type-safe response validation
 *
 * @example
 * ```typescript
 * const app = createKori({
 *   requestValidator: myRequestValidator,
 *   responseValidator: myResponseValidator,
 *   onRouteNotFound: (req) => new Response('Page not found', { status: 404 }),
 *   loggerOptions: { level: 'info' }
 * });
 * ```
 */
export type CreateKoriOptions<
  ReqV extends KoriValidatorBase | undefined = undefined,
  ResV extends KoriValidatorBase | undefined = undefined,
> = {
  /** Request validation configuration */
  requestValidator?: ReqV;
  /** Response validation configuration */
  responseValidator?: ResV;
  onRequestValidationFailure?: KoriInstanceRequestValidationFailureHandler<
    KoriEnvironment,
    KoriRequest,
    KoriResponse,
    ReqV
  >;
  onResponseValidationFailure?: KoriInstanceResponseValidationFailureHandler<
    KoriEnvironment,
    KoriRequest,
    KoriResponse,
    ResV
  >;
  /**
   * What a response validation failure does when no onResponseValidationFailure
   * handler returns a response. Defaults to 'strict' in every environment.
   *
   * - 'strict': log at error level and answer 500 with
   *   `ctx.res.internalError({ message: 'Response validation failed' })`.
   *   Headers set by the handler are discarded.
   * - 'log': log at warn level and send the handler's response unchanged.
   */
  responseValidation?: KoriResponseValidationMode;
  /**
   * Builds the JSON body of every built-in error response: the ctx.res error
   * helpers (badRequest(), notFound(), ...), the default request validation
   * failure (400/415), unhandled errors (500), unmatched routes (404), and
   * response validation failures (500). Applies to child instances too.
   *
   * Defaults to `{ error: { type, message, ...extra } }`. If the formatter
   * throws, returns undefined, or returns a Promise, the default body is sent
   * and the problem is logged.
   */
  errorBody?: KoriErrorBodyFormatter;
  /**
   * Custom handler for requests that don't match any registered routes.
   * Defaults to a JSON 404 built like `ctx.res.notFound()` (shaped by `errorBody`).
   */
  onRouteNotFound?: (req: Request) => MaybePromise<Response>;
  /** Custom route matcher implementation (defaults to HonoRouteMatcher) */
  routeMatcher?: KoriRouteMatcher;
} & LoggerConfig;
