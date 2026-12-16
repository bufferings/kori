// ready(), fetch and close. Web standards only: no Node import.
import { RegExpRouter } from 'hono/router/reg-exp-router';
import { SmartRouter } from 'hono/router/smart-router';
import { TrieRouter } from 'hono/router/trie-router';

import { HttpError, KoriError, KoriValidationError } from './errors.js';
import {
  type AnyFunction,
  type Ctx,
  type Declares,
  type KoriOptions,
  type KoriResponseHelpers,
  type KoriServer,
  type Logger,
  type LoggerFactory,
  type MaybePromise,
  type Over,
  type RouteInfo,
  type StandardSchema,
  type StartCtx,
  type Statuses,
} from './types.js';
import { type Node, type Op, type RouteRec, type Root, type StepOp } from './value.js';

/** One JSON line per call on stdout. */
export const consoleLogger: LoggerFactory = (fields) => {
  const emit = (level: string) => (msg: string, data?: object) =>
    // eslint-disable-next-line no-console -- the default logger writes to stdout
    console.log(JSON.stringify({ level, msg, ...fields, ...data }));
  const child = (f: object) => consoleLogger({ ...fields, ...f });
  return { debug: emit('debug'), info: emit('info'), warn: emit('warn'), error: emit('error'), child };
};

const ADD = Symbol('kori.add');
type AddBox = { [ADD]: 'req' | 'env'; value: object };
const withReq = (value: object): AddBox => ({ [ADD]: 'req', value });
const withEnv = (value: object): AddBox => ({ [ADD]: 'env', value });
const isAdd = (v: unknown, kind: 'req' | 'env'): v is AddBox => (v as AddBox | null | undefined)?.[ADD] === kind;
/** ctx.req member names withReq may not use: the built-ins, and the validated* members added before the handler. */
const BUILT_INS = 'raw url method path pathTemplate param params query queries header headers bodyJson bodyText body';
const RESERVED = new Set(`${BUILT_INS} validatedBody validatedQuery validatedParams`.split(' '));
const EMPTY = Object.freeze({});
const DONE: Promise<unknown> = Promise.resolve(); // shared 'after' when a request registered no defers
/** Malformed JSON is a 400 (validation error on 'body'), from bodyJson() and body validation alike. */
const parseJson = (t: string): unknown => {
  try {
    return JSON.parse(t);
  } catch {
    throw new KoriValidationError('body', [{ message: 'Body is not valid JSON' }]);
  }
};
const none = () => undefined;
const DECODER = new TextDecoder(); // stateless when decode() gets no { stream: true }
const PATHNAME = /^[^:]+:\/\/[^/?#]*([^?#]+)?/; // a Request's url is already normalised
/** application/json or any type/subtype+json, parameters allowed. */
const isJson = (type: string | null) => /^(?:application\/json|[^/;\s]+\/[^;\s]+\+json)\s*(?:;|$)/i.test(type ?? '');
/** For a rebuilt body: content-length is dropped so it is recomputed. */
const withoutLength = (h: Headers) => new Headers([...h].filter(([k]) => k !== 'content-length'));
const unsupported = () => Promise.reject(new HttpError(415, 'Unsupported Media Type'));
/** A user-supplied error answer (errors[...], options.notFound); if it throws, the default 500 (logged). */
const guarded = async (fn: () => MaybePromise<Response>, log: () => Logger): Promise<Response> => {
  try {
    return await fn();
  } catch (e) {
    log().error('error handler failed', { error: describeError(e) });
    return res.internalError();
  }
};
const describeError = (e: unknown) => (e instanceof Error ? (e.stack ?? e.message) : String(e));

// Statuses declared by a step, for OpenAPI: withResponses(requireUser, { '401': ErrorBody })
const RESPONSES = Symbol('kori.responses');
const ORIGINAL = Symbol('kori.original'); // the unwrapped step, so requireOneOf matches either
type Declared = { [RESPONSES]?: Record<string, StandardSchema>; [ORIGINAL]?: AnyFunction };
const original = (f: AnyFunction) => (f as Declared)[ORIGINAL] ?? f;
/**
 * Declares the statuses a step can answer with: on every route that runs it they are typed (`ctx.res.reply`,
 * `ctx.can.fail`) and their bodies checked like its responseSchema (which wins on a clash). Only a route with its own
 * responseSchema rejects a status nobody declares, so on such a route a Response of a status no step or schema
 * declares is a response-validation error: declare it here. A thrown HttpError is not checked.
 * Returns a NEW function (same name); `fn` itself is unchanged and declares nothing where it is used unwrapped
 * (requireOneOf counts the copy as `fn`).
 */
// eslint-disable-next-line typescript/no-empty-object-type -- `{}`: nothing known (a step written on its own)
export function withResponses<D extends Statuses, E = {}, R = {}, P = {}, S = {}, T = unknown>(
  fn: (ctx: Ctx<E, R, P, Over<S, D>>) => T,
  responses: D,
): ((ctx: Ctx<E, R, P, S>) => T) & Declares<D>;
export function withResponses<F extends AnyFunction, D extends Statuses>(fn: F, responses: D): F & Declares<D>;
export function withResponses(fn: AnyFunction, responses: Statuses): AnyFunction {
  const step = (...args: never[]) => fn(...args);
  Object.defineProperty(step, 'name', { value: fn.name });
  (step as Declared)[RESPONSES] = { ...(fn as Declared)[RESPONSES], ...responses };
  (step as Declared)[ORIGINAL] = original(fn);
  return step;
}

/**
 * An onStart that fails ready() listing every route whose onRequest functions include none of `steps` (the same
 * function values given to onRequest, or withResponses copies of them), unless `public` lists it as 'METHOD /path'.
 * A stale `public` entry fails too.
 */
export function requireOneOf(steps: readonly AnyFunction[], options: { public?: readonly string[] } = {}) {
  return function requireOneOfCheck(ctx: StartCtx<unknown>): void {
    const pub = new Set(options.public?.map((e) => e.replace(/^\S+/, (m) => m.toUpperCase())));
    const key = (r: RouteInfo) => `${r.method} ${r.path}`;
    const want = new Set(steps.map(original));
    const open = ctx.routes().filter((r) => !pub.has(key(r)) && !r.requestHooks.some((f) => want.has(original(f))));
    const stale = [...pub].filter((e) => !ctx.routes().some((r) => key(r) === e));
    const why = open.map((r) => `${key(r)} (${r.where}) runs none of them and is not public`);
    why.push(...stale.map((e) => `public entry "${e}" matches no route`), ...(steps.length ? [] : ['no steps given']));
    if (why.length) {
      const names = steps.map((f) => f.name || '<anonymous>').join(', ');
      throw new KoriError(`Kori: requireOneOf(${names}) failed:\n${why.map((w) => `  - ${w}`).join('\n')}`);
    }
  };
}

const stepError = (op: StepOp, what: string) => new KoriError(`Kori: ${op.label} at ${op.where}${what}`);
const isStep = (op: Op | undefined): op is StepOp => op?.k.startsWith('on') === true;
/** The step nodes from the root down to `n`. */
const lineage = (n: Node): { node: Node; op: StepOp }[] => {
  const out: { node: Node; op: StepOp }[] = [];
  for (let c: Node | undefined = n; c; c = c.parent) {
    if (isStep(c.op)) {
      out.unshift({ node: c, op: c.op });
    }
  }
  return out;
};

/** declared: statuses whose bodies are checked (none: nothing checked); any: no own responseSchema, so an
 * undeclared status passes unchecked (a guard step must not break a route that documents nothing). */
type Compiled = {
  rec: RouteRec;
  chain: { op: StepOp; env: object }[];
  env: object;
  declared?: Statuses;
  any?: boolean;
};
type Runtime = { router: SmartRouter<Compiled>; log: LoggerFactory; options: KoriOptions; notFound?: Compiled };

/** Runs `fns` newest first; continues past errors (logged as `what`) and returns them. */
async function drain(fns: (() => MaybePromise<void>)[], log: Logger, what: string) {
  const errors: unknown[] = [];
  for (const fn of fns.splice(0).reverse()) {
    try {
      await fn();
    } catch (e) {
      errors.push(e);
      log.error(what, { error: String(e) });
    }
  }
  return errors;
}

export async function startApp(root: Root): Promise<KoriServer> {
  root.sealed = true;
  const { options } = root;
  const appLog = (options.logger ?? consoleLogger)({ phase: 'app' });

  // 1. A step attached to no route (usually a dropped return value: `app.onRequest(x);`).
  // Report each unused applyPlugin once (not every step inside it), and every unused own step.
  const reportable = (op: Op): op is Extract<Op, { label: string }> =>
    op.k === 'plugin' ? !op.nested : isStep(op) && !op.plugin;
  const dangling = root.nodes.flatMap((n) => (n.op && !n.used && reportable(n.op) ? [n.op] : []));
  if (dangling.length) {
    const msg =
      'Kori: attached to no route (the value it returned was never used to register a route):\n' +
      dangling.map((op) => `  - ${op.label} at ${op.where}`).join('\n');
    if ((options.unattached ?? 'error') === 'error') {
      throw new KoriError(msg);
    }
    appLog.warn(msg);
  }

  const routes: RouteInfo[] = root.routes.map((r) => {
    const ops = lineage(r.node).map((l) => l.op);
    const requestHooks = ops.filter((op) => op.k === 'onRequest').map((op) => op.fn);
    const { requestSchema, responseSchema } = r.spec;
    return {
      ...{ method: r.method, path: r.path, where: r.where, steps: ops.map((op) => op.label), requestHooks },
      ...(requestSchema && { requestSchema }),
      ...(responseSchema && { responseSchema }),
      stepResponses: requestHooks.reduce((acc, fn) => ({ ...acc, ...(fn as Declared)[RESPONSES] }), {}),
      meta: r.spec.meta ?? {},
    };
  });

  // 2. Core only types schemas: running them needs a validator (with 'off', response schemas are never run).
  const off = options.responseValidation === 'off';
  const schemas = (r: RouteInfo) => [r.requestSchema, ...(off ? [] : [r.responseSchema, r.stepResponses])];
  const r = !options.validator && routes.find((x) => schemas(x).some((s) => Object.values(s ?? {}).some(Boolean)));
  if (r) {
    throw new KoriError(`Kori: ${r.method} ${r.path} needs createKori({ validator: stdSchemaValidator() })`);
  }
  // The router compiles on its first match, and a path it can't take would break every request: check now.
  const compiles = (rs: RouteInfo[]) => {
    const probe = new SmartRouter<number>({ routers: [new RegExpRouter(), new TrieRouter()] });
    rs.forEach((x, i) => probe.add(x.method, x.path, i));
    try {
      return !!probe.match('GET', '/');
    } catch {
      return false;
    }
  };
  if (!compiles(routes)) {
    const bad = routes.find((x) => !compiles([x]));
    throw new KoriError(`Kori: the router can't take ${bad ? `${bad.method} ${bad.path}` : 'this set of route paths'}`);
  }

  // 3. onStart: only used values, parent before child; each value its own env (env per position).
  const envs = new Map<Node, object>();
  const envAt = (n: Node | undefined): object => (n ? (envs.get(n) ?? envAt(n.parent)) : EMPTY);
  const closers: (() => MaybePromise<void>)[] = [];
  const defer = (fn: () => MaybePromise<void>) => void closers.push(fn);
  try {
    for (const n of root.nodes) {
      if (!n.used || n.op?.k !== 'onStart') {
        continue;
      }
      const env = envAt(n.parent);
      const out = await n.op.fn({ env, log: () => appLog, defer, withEnv, routes: () => routes });
      if (!isAdd(out, 'env') && out !== undefined) {
        throw stepError(n.op, ' returned neither ctx.withEnv(...) nor nothing');
      }
      const clash = out && Object.keys(out.value).find((k) => Object.hasOwn(env, k));
      if (clash) {
        throw stepError(n.op, `: env key "${clash}" already provided in this chain`);
      }
      envs.set(n, out ? Object.freeze({ ...env, ...out.value }) : env);
    }
  } catch (e) {
    const errs = await drain(closers, appLog, 'close callback failed'); // close what already opened, newest first
    throw errs.length ? new AggregateError([e, ...errs], 'Kori: start failed, and some close callbacks failed too') : e;
  }

  const compile = (rec: RouteRec, info?: RouteInfo): Compiled => {
    const chain = lineage(rec.node).filter((l) => l.op.k !== 'onStart');
    // the route's own statuses win over its steps' (later steps over earlier: see stepResponses)
    const declared = { ...info?.stepResponses, ...info?.responseSchema };
    return {
      ...{ rec, chain: chain.map((l) => ({ op: l.op, env: envAt(l.node) })), env: envAt(rec.node) },
      ...(!off && Object.keys(declared).length && { declared, any: !info?.responseSchema }),
    };
  };
  // Hono's SmartRouter (RegExpRouter, falls back to TrieRouter). Registration order wins.
  const router = new SmartRouter<Compiled>({ routers: [new RegExpRouter(), new TrieRouter()] });
  root.routes.forEach((rec, i) => router.add(rec.method, rec.path, compile(rec, routes[i])));
  const notFound = root.fallback && compile(root.fallback);
  const rt: Runtime = { router, log: options.logger ?? consoleLogger, options, ...(notFound && { notFound }) };

  if (options.routeTable) {
    routes.forEach(({ method, path, steps, where }) => appLog.info('route', { method, path, steps, where }));
  }
  const wraps = [options.wrapRequest ?? []].flat(); // outer first
  // in-flight count (requests and their defers); close() waits for it to reach 0
  let closing: Promise<void> | undefined;
  let inflight = 0;
  let idle: (() => void) | undefined;
  const settled = () => void (--inflight === 0 && idle?.());
  const track = (p: Promise<unknown>) => void (inflight++, p.then(settled, settled));
  return {
    routes: () => routes,
    fetch(raw, opts) {
      if (closing) {
        return Promise.resolve(res.json({ error: 'Service Unavailable' }, 503));
      }
      const run = async () => {
        const { response, after } = await handle(raw, rt);
        if (after !== DONE) {
          track(after);
        }
        opts?.waitUntil?.(after);
        return response;
      };
      const p = wraps.reduceRight<() => Promise<Response>>((inner, w) => () => w(raw, inner), run)();
      track(p);
      return p;
    },
    close: () =>
      (closing ??= (async () => {
        if (inflight) {
          await new Promise<void>((r) => (idle = r)); // requests and their defers finish first
        }
        const errs = await drain(closers, appLog, 'close callback failed');
        if (errs.length) {
          throw new AggregateError(errs, `Kori: ${errs.length} close callback(s) failed`);
        }
      })()),
  };
}

/** The route and its decoded params; params undefined = malformed percent-encoding. Trailing slash ignored. */
function match(router: SmartRouter<Compiled>, method: string, pathname: string) {
  const m = router.match(method, pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname);
  const hit = m[0][0];
  const params: Record<string, string> = {};
  try {
    for (const [k, v] of Object.entries(hit?.[1] ?? {})) {
      const value = m[1] ? m[1][v as number] : (v as string);
      if (value !== undefined) {
        params[k] = decodeURIComponent(value);
      }
    }
  } catch {
    return { route: hit?.[0], params: undefined };
  }
  return { route: hit?.[0], params };
}

async function handle(raw: Request, rt: Runtime): Promise<{ response: Response; after: Promise<unknown> }> {
  const { errors } = rt.options;
  // URL object and logger are made only when used
  const href = raw.url;
  const pathname = PATHNAME.exec(href)?.[1] ?? '/';
  let url: URL | undefined;
  let log: Logger | undefined;
  const getUrl = () => (url ??= new URL(href));
  const getLog = () => (log ??= rt.log({ method: raw.method, path: pathname }));
  const isHead = raw.method === 'HEAD'; // HEAD runs the GET route; the body is dropped at the end
  const found = match(rt.router, isHead ? 'GET' : raw.method, pathname);
  const { params } = found;
  if (!params) {
    const message = 'Malformed percent-encoding in path';
    const error = new KoriValidationError('params', [{ message }]);
    const response = await guarded(() => errors?.[400]?.(error, raw) ?? res.badRequest(message), getLog);
    return { response: headless(isHead, response), after: DONE };
  }
  // unmatched requests run the chain of the value that registered notFound(), if any
  const route = found.route ?? rt.notFound;
  if (!route) {
    const nf = errors?.[404] ?? rt.options.notFound;
    return { response: headless(isHead, await guarded(() => (nf ? nf(raw) : res.notFound()), getLog)), after: DONE };
  }

  // The body is read once, as bytes; bodyJson/bodyText/validation share it.
  let textP: Promise<string> | undefined;
  let bytes: ArrayBuffer | undefined;
  const bodyText = () => (textP ??= raw.arrayBuffer().then((b) => DECODER.decode((bytes = b))));
  const bodyJson = () => (isJson(raw.headers.get('content-type')) ? bodyText().then(parseJson) : unsupported());
  const queries = () =>
    Object.fromEntries([...new Set(getUrl().searchParams.keys())].map((k) => [k, getUrl().searchParams.getAll(k)]));
  const req: Record<string, unknown> = {
    // after the body was read, a fresh Request rebuilt from the cached bytes (its body can be read again);
    // while the read is still in flight, the original (whose body is already being consumed)
    raw: () => (raw.bodyUsed && bytes ? new Request(raw, { body: bytes, headers: withoutLength(raw.headers) }) : raw),
    url: getUrl,
    method: () => raw.method,
    path: () => safeDecode(pathname),
    pathTemplate: () => route.rec.path,
    param: (n: string) => params[n],
    params: () => ({ ...params }),
    query: (n: string) => getUrl().searchParams.get(n) ?? undefined,
    queries,
    header: (n: string) => raw.headers.get(n) ?? undefined,
    headers: () => raw.headers,
    bodyJson,
    bodyText,
  };
  const { requestSchema: schema, handler } = route.rec.spec;

  const defers: ((r: Response) => MaybePromise<void>)[] = [];
  const defer = (fn: (r: Response) => MaybePromise<void>) => void defers.push(fn);
  const ctxAt = (env: object) => ({ env, req, res, can: CAN, log: getLog, defer, withReq });
  // A step's or the handler's Response is checked against the route's declared statuses (if it has any).
  const where = () => `${route.rec.method} ${route.rec.path}`;
  const checked = (r: Response) =>
    route.declared ? checkResponse(r, route.declared, { where: where(), isHead, rt, log: getLog, any: route.any }) : r;

  // After every step: validate (params, query, body), then the handler.
  const endpoint = async (): Promise<Response> => {
    if (schema?.params) {
      req.validatedParams = await validate(rt, schema.params, { ...params }, 'params');
    }
    if (schema?.query) {
      // a key given once is a string, given several times a string[]
      const q = Object.fromEntries(Object.entries(queries()).map(([k, v]) => [k, v.length === 1 ? v[0] : v]));
      req.validatedQuery = await validate(rt, schema.query, q, 'query');
    }
    if (schema?.body) {
      const json = await bodyJson();
      req.validatedBody = await validate(rt, schema.body, json, 'body');
    }
    const out = await failed(handler, ctxAt(route.env));
    if (!(out instanceof Response)) {
      throw new KoriError(`Kori: handler for ${where()} did not return a Response`);
    }
    return checked(out);
  };

  // The chain, in written order. An error is turned into a Response where it is thrown, by the onErrors written
  // BEFORE that point (innermost first; an onError that throws passes the new error outward), else by the default
  // (HttpError -> its status, anything else -> 500). Every onResponse written before that point then sees it.
  const chain = route.chain;
  const resolveError = async (error: unknown, upTo: number): Promise<Response> => {
    for (let j = upTo - 1; j >= 0; j--) {
      const link = chain[j];
      try {
        const r = link?.op.k === 'onError' ? await link.op.fn(ctxAt(link.env), error) : undefined;
        if (r instanceof Response) {
          return r;
        }
      } catch (e) {
        error = e;
      }
    }
    return fallback(error, getLog, errors, raw);
  };
  const run = async (i: number): Promise<Response> => {
    const link = chain[i];
    if (!link) {
      return endpoint().catch((e: unknown) => resolveError(e, i));
    }
    const { op, env } = link;
    if (op.k === 'onError') {
      return run(i + 1); // used by resolveError
    }
    try {
      if (op.k === 'onResponse') {
        const r = await run(i + 1);
        const out = await op.fn(ctxAt(env), r);
        if (out === undefined || out instanceof Response) {
          return out ?? r;
        }
        throw stepError(op, ' returned neither a Response nor nothing');
      }
      const out = await failed(op.fn, ctxAt(env)); // each step sees the env as of its position
      if (out instanceof Response) {
        return await checked(out); // reject: later steps and the handler do not run
      }
      if (!isAdd(out, 'req') && out !== undefined) {
        throw stepError(op, ' returned neither ctx.withReq(...), a Response nor nothing');
      }
      for (const k of out ? Object.keys(out.value) : []) {
        const clash = RESERVED.has(k)
          ? `withReq key "${k}" shadows a built-in request member`
          : Object.hasOwn(req, k) && `request key "${k}" already provided in this chain`;
        if (clash) {
          throw stepError(op, `: ${clash}`);
        }
      }
      Object.assign(req, out?.value);
    } catch (e) {
      return resolveError(e, i);
    }
    return run(i + 1);
  };
  const response = headless(isHead, await run(0));
  // defers run AFTER the response is handed back (LIFO); close() waits for them.
  const runDefers = () =>
    drain(
      defers.map((d) => () => d(response)),
      getLog(),
      'defer failed',
    );
  return { response, after: defers.length ? DONE.then(runDefers) : DONE };
}
const headless = (isHead: boolean, r: Response) =>
  isHead ? new Response(null, { status: r.status, statusText: r.statusText, headers: r.headers }) : r;

// ctx.can.fail(status, body?) throws a CanFail; the step or handler that threw it answers its response.
class CanFail extends Error {
  readonly response: Response;
  constructor(response: Response) {
    super(`can.fail(${response.status})`);
    this.response = response;
  }
}
const CAN = {
  fail: (status: number, body?: unknown) => {
    throw new CanFail(body === undefined ? new Response(null, { status }) : res.reply(status, body));
  },
};
const caught = (e: unknown) => {
  if (e instanceof CanFail) {
    return e.response;
  }
  throw e;
};
/** Calls a step or handler; a can.fail() it threw (or rejected with) becomes its answer. */
const failed = (fn: StepOp['fn'], ctx: object): unknown => {
  try {
    const out = fn(ctx);
    return out instanceof Promise ? out.catch(caught) : out;
  } catch (e) {
    return caught(e);
  }
};

// Runtime response check. reply() remembers its body so it need not be re-parsed.
const REPLIED = new WeakMap<Response, unknown>();
const LOGGED = new WeakSet<object>();
type Check = { where: string; isHead: boolean; rt: Runtime; log: () => Logger; any?: boolean | undefined };
// Status (c.any: an undeclared status passes unchecked); the body only when it is JSON. No body is checked as
// `undefined` (fails a schema that needs one), except on statuses that never carry one and for HEAD. A mismatch is
// always logged. 'strict': it then throws (onErrors in scope, else 500), a valid body is sent as the schema output.
// 'log': the handler's response is always sent unchanged.
async function checkResponse(out: Response, rs: Record<string, StandardSchema>, c: Check): Promise<Response> {
  const strict = c.rt.options.responseValidation !== 'log';
  const fail = (what: string, issues: unknown = [{ message: what.trim() }]) => {
    const msg = `Kori: ${c.where}${what}`;
    c.log().error(msg, { route: c.where, status: out.status, issues }); // always, so an onError cannot hide it
    if (strict) {
      const e = new KoriError(msg);
      LOGGED.add(e); // already logged: the 500 fallback does not log it again
      throw e;
    }
    return out;
  };
  const schema = rs[String(out.status)];
  if (!schema) {
    return c.any ? out : fail(` answered ${out.status}, which neither its responseSchema nor its steps declare`);
  }
  const bodiless = out.body === null;
  if (bodiless ? c.isHead || [204, 205, 304].includes(out.status) : !isJson(out.headers.get('content-type'))) {
    return out;
  }
  const replied = REPLIED.has(out);
  const body: unknown = bodiless ? undefined : replied ? REPLIED.get(out) : await out.clone().json().catch(none);
  // ready() made sure there is a validator. In 'log' a throwing validator is logged, never answered.
  let threw = false;
  const r = await c.rt.options.validator?.validate(schema, body).catch((e: unknown) => {
    if (strict) {
      throw e;
    }
    threw = true;
    c.log().error(`Kori: ${c.where}: response validator threw`, { route: c.where, status: out.status, error: e });
  });
  if (threw) {
    return out;
  }
  if (!r?.ok) {
    return fail(`: ${out.status} ${bodiless ? 'missing body' : 'body'} fails its responseSchema`, r?.issues);
  }
  if (!strict || bodiless || (replied && sameJson(r.value, body))) {
    return out; // output unchanged: send the original Response
  }
  const init = { status: out.status, statusText: out.statusText, headers: withoutLength(out.headers) };
  return new Response(JSON.stringify(r.value), init);
}
/** Equal as JSON, key order ignored (a schema output lists keys in schema order). Unsure (not plain data) = false. */
const isPlain = (v: unknown): v is Record<string, unknown> => {
  const proto: unknown = typeof v === 'object' && v !== null ? Object.getPrototypeOf(v) : undefined;
  return proto === Object.prototype || proto === null;
};
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameJson(x, b[i]));
  }
  if (!isPlain(a) || !isPlain(b)) {
    return false;
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && sameJson(a[k], b[k]));
}
/** The schema output, as a validated* member of ctx.req. */
async function validate(rt: Runtime, s: StandardSchema, value: unknown, where: 'body' | 'query' | 'params') {
  const r = await rt.options.validator?.validate(s, value); // ready() made sure there is a validator
  if (!r?.ok) {
    throw new KoriValidationError(where, r?.issues ?? []);
  }
  return () => r.value;
}
async function fallback(error: unknown, log: () => Logger, errors: KoriOptions['errors'], raw: Request) {
  const on400 = errors?.[400];
  if (error instanceof KoriValidationError && on400) {
    return guarded(() => on400(error, raw), log);
  }
  if (error instanceof HttpError) {
    return Response.json({ error: error.message, ...error.details }, { status: error.status });
  }
  if (!(error instanceof KoriError && LOGGED.has(error))) {
    log().error('unhandled error', { error: describeError(error) });
  }
  const on500 = errors?.[500];
  return on500 ? guarded(() => on500(error, raw), log) : res.internalError();
}
const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** A Response with `content-type: type` unless the headers set one. */
const typed =
  (type: string) =>
  (body: string, status = 200, headers?: HeadersInit) => {
    const h = new Headers(headers);
    if (!h.has('content-type')) {
      h.set('content-type', type);
    }
    return new Response(body, { status, headers: h });
  };
const errorJson =
  (status: number, fallbackMessage: string) =>
  (message = fallbackMessage) =>
    Response.json({ error: message }, { status });
const res: KoriResponseHelpers & { reply(status: number, body: unknown, headers?: HeadersInit): Response } = {
  json: (body, status, headers) => typed('application/json')(JSON.stringify(body), status, headers),
  text: typed('text/plain; charset=utf-8'),
  empty: (status = 204, headers) => new Response(null, { status, ...(headers && { headers }) }),
  redirect: (location, status = 302) => new Response(null, { status, headers: { location } }),
  withHeaders: (r, headers) => {
    const copy = new Response(r.body, r);
    for (const [k, v] of new Headers(headers)) {
      copy.headers.set(k, v);
    }
    return copy;
  },
  badRequest: (message = 'Bad Request', issues?: unknown) =>
    Response.json({ error: message, ...(issues !== undefined && { issues }) }, { status: 400 }),
  unauthorized: errorJson(401, 'Unauthorized'),
  forbidden: errorJson(403, 'Forbidden'),
  notFound: errorJson(404, 'Not Found'),
  internalError: errorJson(500, 'Internal Server Error'),
  reply: (status, body, headers) => {
    const r = res.json(body, status, headers);
    REPLIED.set(r, body);
    return r;
  },
};
