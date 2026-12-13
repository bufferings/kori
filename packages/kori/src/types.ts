/* eslint-disable typescript/no-empty-object-type -- `{}` is the identity of the env/req intersections */
// Public types. A chain of steps is an immutable VALUE: the app, a group, one route's extra steps and a plugin
// are the same chain, built with the same verbs. A route runs exactly the chain of the value it was registered on,
// in written order, and its ctx type is computed from that same chain.
import {
  type EnvOut,
  type NoAny,
  type PathParams,
  type ReqOut,
  type StartCheck,
  type StartRet,
  type StepCheck,
  type StepRet,
  type UseCheck,
} from './checks.js';
import { type KoriValidationError, type KoriValidationIssue } from './errors.js';

export type MaybePromise<T> = T | Promise<T>;
/** Any function. Used where only identity matters (step lists, `withResponses`). */
export type AnyFunction = (...args: never[]) => unknown;

declare const ADD_REQ: unique symbol;
declare const ADD_ENV: unique symbol;
/** Phantom key that carries a value's or plugin's type parameters. */
export declare const TYPES: unique symbol;

/** Returned by ctx.withReq(x). Only this token adds request context. */
export type AddReq<X> = { readonly [ADD_REQ]: X };
/** Returned by ctx.withEnv(x) inside onStart. Only this token adds env. */
export type AddEnv<X> = { readonly [ADD_ENV]: X };

// ---- logger (core has no Node import; an adapter may supply a factory and wrapRequest)
type Fields = Record<string, unknown>;
type LogFn = (msg: string, data?: Fields) => void;
/** `child(fields)`: a logger that adds `fields` to every line. */
export type Logger = { debug: LogFn; info: LogFn; warn: LogFn; error: LogFn; child(fields: Fields): Logger };
export type LoggerFactory = (fields: Fields) => Logger;

// ---- Standard Schema v1 (the minimal surface; zod, valibot, arktype implement it)
export type StandardSchema<I = unknown, O = I> = {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => MaybePromise<
      { readonly value: O; readonly issues?: undefined } | { readonly issues: readonly { readonly message: string }[] }
    >;
    readonly types?: { readonly input: I; readonly output: O } | undefined;
  };
};
export type SchemaOut<S> = S extends StandardSchema<unknown, infer O> ? O : never;
export type SchemaIn<S> = S extends StandardSchema<infer I, unknown> ? I : never;

// ---- validator: core only types schemas; a validator package runs them (@korix/std-schema-adapter)
export type KoriValidationResult = { ok: true; value: unknown } | { ok: false; issues: readonly KoriValidationIssue[] };
/** Runs a schema. Request params/query/body and response bodies all go through it. */
export type KoriValidator = { validate(schema: StandardSchema, value: unknown): Promise<KoriValidationResult> };

// ---- request: built-in members. Their names are RESERVED: withReq may not shadow them.
export type KoriRequest<Params = {}> = {
  /**
   * The incoming Request. Once the body was read (bodyJson, bodyText or body validation), each call returns a
   * new Request rebuilt from the cached bytes (without content-length), so it can be read again. Called while that
   * read is still in flight (not awaited yet), it returns the original Request, whose body is already in use.
   */
  raw(): Request;
  url(): URL;
  method(): string;
  /** Decoded request path, e.g. "/org/a b/users/1". */
  path(): string;
  /** The route's normalised full path, e.g. "/org/:org/users/:id". */
  pathTemplate(): string;
  /** Typed from the route path, including prefixes. Values are raw strings (see validatedParams). */
  param<K extends keyof Params & string>(name: K): Params[K];
  params(): Params;
  query(name: string): string | undefined;
  queries(): Record<string, string[]>;
  header(name: string): string | undefined;
  headers(): Headers;
  /**
   * The body is read once; bodyJson, bodyText and body validation share that read. bodyJson and body validation
   * need a JSON content-type (application/json or any +json type), else they throw HttpError(415).
   */
  bodyJson(): Promise<unknown>;
  bodyText(): Promise<string>;
};
/** ctx.req member names withReq may not use (also checked at runtime). */
export type ReservedReqKey = keyof KoriRequest | 'body' | 'validatedBody' | 'validatedQuery' | 'validatedParams';

export type KoriResponseHelpers = {
  json(body: unknown, status?: number, headers?: HeadersInit): Response;
  text(body: string, status?: number, headers?: HeadersInit): Response;
  empty(status?: number, headers?: HeadersInit): Response;
  redirect(location: string, status?: 301 | 302 | 303 | 307 | 308): Response;
  /** A copy of `response` with `headers` set (works even when the original's headers are immutable). */
  withHeaders(response: Response, headers: HeadersInit): Response;
  badRequest(message?: string, issues?: unknown): Response;
  unauthorized(message?: string): Response;
  forbidden(message?: string): Response;
  notFound(message?: string): Response;
  internalError(message?: string): Response;
};

// ---- declared statuses: a map status -> schema (route responseSchema, withResponses steps)
export type Statuses = Record<string, StandardSchema>;
declare const DECLARES: unique symbol;
declare const CAN: unique symbol;
/** Phantom type of a step wrapped by withResponses(step, responses). */
export type Declares<D> = { readonly [DECLARES]?: D };
/** `I` over `O`: the inner declaration wins on a clash. One flat map, so repeated redeclaration does not nest. */
export type Over<O, I> = [keyof I] extends [never]
  ? O
  : { [K in keyof O | keyof I]: K extends keyof I ? I[K] : K extends keyof O ? O[K] : never };
export type StatusOf<M> = Num<keyof M>;
type Num<K> = K extends `${infer N extends number}` ? N : never;
// The body arguments per declared status; the body may be left out only when the schema's input accepts undefined.
// reply: a union of argument tuples, so a status picks its body type.
type Body<S> = undefined extends SchemaIn<S> ? [body?: SchemaIn<S>] : [body: SchemaIn<S>];
type Bodies<M> = { [K in keyof M as Num<K>]: Body<M[K]> };
type Rest<T> = T extends unknown[] ? T : never;
type ReplyArgs<M> = {
  [K in keyof M]: undefined extends SchemaIn<M[K]>
    ? [status: Num<K>, body?: SchemaIn<M[K]>, headers?: HeadersInit]
    : [status: Num<K>, body: SchemaIn<M[K]>, headers?: HeadersInit];
}[keyof M];
/**
 * Ends the request with a declared status: `fail(status, body?)` throws; the framework answers JSON `body` (no body:
 * an empty response) with that status, checked like any response. S: the declared statuses; M: their schemas.
 * The body may be left out only when that status's schema accepts undefined.
 * A helper taking `KoriCan<409>` accepts any `ctx.can` that declares 409 (its body is checked at runtime only).
 *
 * `fail` throws an Error subclass: a `try/catch` around it in your own code catches it (rethrow what you do not
 * handle). It is answered only from a step or handler; thrown from onError, onResponse or a defer it is an ordinary
 * error. A step annotated `Ctx<...>` sees only the statuses its annotation names.
 */
export type KoriCan<S extends number, M = never> = {
  /** phantom: which cans fit where. Statuses contravariant, schemas covariant (none: a helper typed by status only). */
  readonly [CAN]?: (status: S) => [M] extends [never] ? unknown : M;
  // Generic in the status (not a union of argument tuples), so a can whose status needs a body still fits a helper
  // typed by status only.
  // K is inferred from the argument (not constrained to S), so an undeclared status fails AT the status argument with a
  // message naming the declared statuses, and the body is only required for a declared status whose schema needs it.
  fail<const K extends number>(
    status: K extends S ? K : { readonly 'status is not declared; declared': S },
    // eslint-disable-next-line typescript/no-explicit-any -- a helper typed by status only takes any body
    ...body: [M] extends [never] ? [body?: any] : K extends S ? Rest<Bodies<M>[K & keyof Bodies<M>]> : [body?: unknown]
  ): never;
};
/** Typed reply: status must be a declared key, body must match that status's schema input. */
export type TypedRes<M> = { reply(...args: ReplyArgs<M>): Response };

/**
 * Request context. Covariant in Env and Req: a step typed for less fits a scope with more.
 * S: the statuses declared at this point (by withResponses steps, and for a handler its responseSchema).
 */
export type Ctx<Env, Req, Params = {}, S = {}> = {
  readonly env: Env;
  readonly req: KoriRequest<Params> & Req;
  readonly res: KoriResponseHelpers & TypedRes<S>;
  readonly can: KoriCan<StatusOf<S>, S>;
  log(): Logger;
  /** Runs after the response is final (also after a reject or an error), last registered first. */
  defer(fn: (response: Response) => MaybePromise<void>): void;
  withReq<X extends object>(value: X): AddReq<X>;
};
/** onError's ctx: what had run BEFORE the onError (it only handles what comes after it). */
export type ErrorCtx<Env, Req, Params = {}> = Omit<Ctx<Env, Req, Params>, 'withReq' | 'can'>;
/** onResponse's ctx: same as onError's. */
export type ResponseCtx<Env, Req, Params = {}> = Omit<Ctx<Env, Req, Params>, 'withReq' | 'can'>;

export type StartCtx<Env> = {
  readonly env: Env;
  log(): Logger;
  /** Runs on close(), last registered first across the whole app. */
  defer(fn: () => MaybePromise<void>): void;
  withEnv<X extends object>(value: X): AddEnv<X>;
  /** Every route the app serves, with its steps and schemas (for OpenAPI and similar). */
  routes(): readonly RouteInfo[];
};

export type RequestSchema = Readonly<{ body?: StandardSchema; query?: StandardSchema; params?: StandardSchema }>;
export type RouteInfo = {
  readonly method: string;
  /** Full, normalised path including prefixes. */
  readonly path: string;
  /** Ordered steps: kind(label); label = function name or <anonymous file:line:col>; plugin steps "plugin.kind(label)". */
  readonly steps: readonly string[];
  /** Where the route was registered (file:line:col). */
  readonly where: string;
  readonly requestSchema?: RequestSchema;
  readonly responseSchema?: Readonly<Record<string, StandardSchema>>;
  /** The onRequest functions this route runs, in order (for start checks such as deny-by-default). */
  readonly requestHooks: readonly AnyFunction[];
  /** Statuses its onRequest steps declare with withResponses() (for OpenAPI). */
  readonly stepResponses: Readonly<Record<string, StandardSchema>>;
  /** The route definition's `meta`, unchanged (`{}` when absent). */
  readonly meta: Readonly<Record<string, unknown>>;
};

export type Handler<E, R, Pp, S = {}> = (ctx: Ctx<E, R, Pp, S>) => MaybePromise<Response>;
type Validated<B, Q, Ps> = ([B] extends [never] ? {} : { validatedBody(): SchemaOut<B> }) &
  ([Q] extends [never] ? {} : { validatedQuery(): SchemaOut<Q> }) &
  ([Ps] extends [never] ? {} : { validatedParams(): SchemaOut<Ps> });
export type RouteDef<E, R, Pp, B, Q, Ps, RS extends Statuses = {}, S = {}> = {
  /** Validated after every step, before the handler: params, query, body (JSON). Failure throws KoriValidationError. */
  requestSchema?: { body?: B; query?: Q; params?: Ps };
  /**
   * Per status; adds to (and overrides) the statuses its steps declare. Types `ctx.res.reply` and `ctx.can.fail`;
   * checked at runtime unless responseValidation is 'off'. With it, a status declared by neither it nor a step is an
   * error, also for a Response a step returns (declare that with withResponses); without it, only bodies of
   * step-declared statuses are checked. A thrown HttpError is never checked.
   */
  responseSchema?: RS;
  /** Free-form data for tools such as OpenAPI (`meta.openapi`). Core never reads it; see RouteInfo.meta. */
  meta?: Readonly<Record<string, unknown>>;
  handler: (ctx: Ctx<E, R & Validated<B, Q, Ps>, Pp, Over<S, RS>>) => MaybePromise<Response>;
};
type ErrorFn<E, R, Pp> = (ctx: ErrorCtx<E, R, Pp>, error: unknown) => MaybePromise<Response | void>;
type ResponseFn<E, R, Pp> = (ctx: ResponseCtx<E, R, Pp>, response: Response) => MaybePromise<Response | void>;
type SS = StandardSchema;
type RouteMethodOf<E, R, P extends string, S, Ret> = {
  <Path extends string>(path: Path, handler: Handler<E, R, PathParams<`${P}${Path}`>, S>): Ret;
  <Path extends string, B extends SS = never, Q extends SS = never, Ps extends SS = never, RS extends Statuses = {}>(
    path: Path,
    def: RouteDef<E, R, PathParams<`${P}${Path}`>, B, Q, Ps, RS, S>,
  ): Ret;
};

// ---- plugin = a detached chain
export type KoriPlugin<NE, NR, AE, AR, AS = {}> = {
  /** phantom: what it needs (ne/nr) and what its own steps add (ae/ar) and declare (as) */
  readonly [TYPES]?: { ne: NE; nr: NR; ae: AE; ar: AR; as: AS };
  readonly name: string;
  onStart<T extends StartRet>(
    fn: (ctx: StartCtx<NE & AE>) => T & StartCheck<T, NE & AE>,
    ...noAny: NoAny<T>
  ): KoriPlugin<NE, NR, AE & EnvOut<T>, AR, AS>;
  onRequest<T extends StepRet, D = {}>(
    fn: ((ctx: Ctx<NE & AE, NR & AR, {}, AS>) => T & StepCheck<T, NR & AR>) & Declares<D>,
    ...noAny: NoAny<T>
  ): KoriPlugin<NE, NR, AE, AR & ReqOut<T>, Over<AS, D>>;
  onResponse(fn: ResponseFn<NE & AE, NR & AR, {}>): KoriPlugin<NE, NR, AE, AR, AS>;
  onError(fn: ErrorFn<NE & AE, NR & AR, {}>): KoriPlugin<NE, NR, AE, AR, AS>;
  applyPlugin<P extends AnyPlugin>(
    plugin: P & UseCheck<P, NE & AE, NR & AR>,
  ): KoriPlugin<NE, NR, AE & PEnv<P>, AR & PReq<P>, Over<AS, PStat<P>>>;
  // Plugin routes: paths are relative to where the plugin is applied (prefix params are not visible here).
  // eslint-disable-next-line typescript/consistent-indexed-object-style -- Record<> here would be a circular alias
} & { [M in Method]: RouteMethodOf<NE & AE, NR & AR, '', AS, KoriPlugin<NE, NR, AE, AR, AS>> };
type Need<N, K extends string> = N extends Record<K, infer X> ? X : {};
export type FreshPlugin = KoriPlugin<{}, {}, {}, {}> & {
  /** Declare what the plugin needs from the chain it is applied to. Checked at applyPlugin. */
  needs<N extends { env?: object; req?: object }>(): KoriPlugin<Need<N, 'env'>, Need<N, 'req'>, {}, {}>;
};
// eslint-disable-next-line typescript/no-explicit-any -- matches every plugin regardless of variance
export type AnyPlugin = KoriPlugin<any, any, any, any, any>;
export type PTypes<P> = P extends { readonly [TYPES]?: infer T } ? NonNullable<T> : never;
type PEnv<P> = PTypes<P> extends { ae: infer X } ? X : never;
type PReq<P> = PTypes<P> extends { ar: infer X } ? X : never;
type PStat<P> = PTypes<P> extends { as: infer X } ? X : {};

// ---- the app value
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete' | 'options';

/** A scope is a value. Every method returns a NEW value, except route methods, which return this one. */
export type Kori<E, R, P extends string = '', S = {}> = {
  readonly [TYPES]?: { env: E; req: R; prefix: P; statuses: S };
  /** Runs once at ready(), only if some route uses the returned value. Env added here is visible to steps AFTER it. */
  onStart<T extends StartRet>(
    fn: (ctx: StartCtx<E>) => T & StartCheck<T, E>,
    ...noAny: NoAny<T>
  ): Kori<E & EnvOut<T>, R, P, S>;
  /**
   * Adds a step for routes registered on the returned value. `this` is unchanged. A step wrapped by
   * withResponses() adds its statuses to the routes below it (typed, bodies checked like their responseSchema).
   */
  onRequest<T extends StepRet, D = {}>(
    fn: ((ctx: Ctx<E, R, PathParams<P>, S>) => T & StepCheck<T, R>) & Declares<D>,
    ...noAny: NoAny<T>
  ): Kori<E, R & ReqOut<T>, P, Over<S, D>>;
  /** Sees (and may replace) every response produced by what is written AFTER it. Innermost first. */
  onResponse(fn: ResponseFn<E, R, PathParams<P>>): Kori<E, R, P, S>;
  /** Handles errors thrown by what is written AFTER it. Innermost first. Return nothing to pass outward. */
  onError(fn: ErrorFn<E, R, PathParams<P>>): Kori<E, R, P, S>;
  prefix<X extends string>(path: X): Kori<E, R, `${P}${X}`, S>;
  applyPlugin<Pl extends AnyPlugin>(
    plugin: Pl & UseCheck<Pl, E, R>,
  ): Kori<E & PEnv<Pl>, R & PReq<Pl>, P, Over<S, PStat<Pl>>>;
  /** The answer for requests no route matches, run through THIS value's chain. Once per app. */
  notFound(handler: Handler<E, R, {}>): Kori<E, R, P, S>;
  /**
   * Seals the whole app (whichever value it is called on), checks unattached steps, runs onStart steps.
   * The only way to get fetch. Calling it again returns the same promise.
   */
  ready(): Promise<KoriServer>;
  // eslint-disable-next-line typescript/consistent-indexed-object-style -- Record<> here would be a circular alias
} & { [M in Method]: RouteMethodOf<E, R, P, S, Kori<E, R, P, S>> };

export type KoriServer = {
  /** Web-standard handler. After close() has begun, answers 503. */
  fetch(request: Request, opts?: { waitUntil?(p: Promise<unknown>): void }): Promise<Response>;
  /** Waits for in-flight requests and defers, then runs onStart defers LIFO; throws an AggregateError. Idempotent. */
  close(): Promise<void>;
  routes(): readonly RouteInfo[];
};

/** Wraps one request: call `run()` (once) for Kori's answer, or answer without it. */
export type WrapRequest = (request: Request, run: () => Promise<Response>) => Promise<Response>;

export type KoriOptions = {
  /** Runs requestSchema and responseSchema. Required (checked at ready()) when a route has any schema to run. */
  validator?: KoriValidator;
  logger?: LoggerFactory;
  /**
   * App-wide wrapper around each request (e.g. AsyncLocalStorage.run, CORS). Cannot change ctx or its types.
   * An array composes outer-first: `[a, b]` = a wraps b wraps the request; `[]` = no wrapper.
   */
  wrapRequest?: WrapRequest | readonly WrapRequest[];
  /** Log one info line per route at ready() (`route`, `{ method, path, steps, where }`), in registration order. */
  routeTable?: boolean;
  /** A step attached to no route: fail ready() (default) or log a warning. Such steps never run. */
  unattached?: 'error' | 'warn';
  /** Answer for a request no route matches when no value registered notFound(handler). Default: 404 JSON. */
  notFound?: (request: Request) => MaybePromise<Response>;
  /**
   * Framework-made error bodies when no onError answered: 400 (validation, bad path encoding),
   * 404 (no route and no notFound(handler); overrides `notFound`), 500 (unhandled error).
   */
  errors?: {
    400?: (error: KoriValidationError, request: Request) => MaybePromise<Response>;
    404?: (request: Request) => MaybePromise<Response>;
    500?: (error: unknown, request: Request) => MaybePromise<Response>;
  };
  /**
   * responseSchema at runtime: 'strict' (default) checks the status, and the body when it is JSON (a mismatch is a 500);
   * 'log' checks the same but only logs a mismatch (error level) and always sends the handler's response unchanged;
   * 'off' only types them.
   */
  responseValidation?: 'strict' | 'log' | 'off';
};
