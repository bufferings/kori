// ready(), fetch and close. Web standards only: no Node import.
import { RegExpRouter } from 'hono/router/reg-exp-router';
import { SmartRouter } from 'hono/router/smart-router';
import { TrieRouter } from 'hono/router/trie-router';

import { HttpError, KoriError, KoriValidationError } from './errors.js';
import {
  type AnyFunction,
  type KoriOptions,
  type KoriResponseHelpers,
  type KoriServer,
  type Logger,
  type LoggerFactory,
  type MaybePromise,
  type RouteInfo,
  type StandardSchema,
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
const parseJson = (t: string): unknown => JSON.parse(t);
const PATHNAME = /^[^:]+:\/\/[^/?#]*([^?#]+)?/; // a Request's url is already normalised

// Statuses declared by a step, for OpenAPI: withResponses(requireUser, { '401': ErrorBody })
const RESPONSES = Symbol('kori.responses');
type Declared = { [RESPONSES]?: Record<string, StandardSchema> };
/** Declares the statuses a step can answer with (listed on every route that runs it). Returns the same function. */
export function withResponses<F extends AnyFunction>(fn: F, responses: Record<string, StandardSchema>): F {
  (fn as Declared)[RESPONSES] = { ...(fn as Declared)[RESPONSES], ...responses };
  return fn;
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

type Compiled = { rec: RouteRec; chain: { op: StepOp; env: object }[]; env: object };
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
    };
  });

  // 2. onStart: only used values, parent before child; each value its own env (env per position).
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
      const clash = out && Object.keys(out.value).find((k) => k in env);
      if (clash) {
        throw stepError(n.op, `: env key "${clash}" already provided in this chain`);
      }
      envs.set(n, out ? Object.freeze({ ...env, ...out.value }) : env);
    }
  } catch (e) {
    const errs = await drain(closers, appLog, 'close callback failed'); // close what already opened, newest first
    throw errs.length ? new AggregateError([e, ...errs], 'Kori: start failed, and some close callbacks failed too') : e;
  }

  const compile = (rec: RouteRec): Compiled => {
    const chain = lineage(rec.node).filter((l) => l.op.k !== 'onStart');
    return { rec, chain: chain.map((l) => ({ op: l.op, env: envAt(l.node) })), env: envAt(rec.node) };
  };
  // Hono's SmartRouter (RegExpRouter, falls back to TrieRouter). Registration order wins.
  const router = new SmartRouter<Compiled>({ routers: [new RegExpRouter(), new TrieRouter()] });
  for (const rec of root.routes) {
    router.add(rec.method, rec.path, compile(rec));
  }
  const notFound = root.fallback && compile(root.fallback);
  const rt: Runtime = { router, log: options.logger ?? consoleLogger, options, ...(notFound && { notFound }) };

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
      const p = options.wrapRequest ? options.wrapRequest(raw, run) : run();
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
    return { response: await (errors?.[400]?.(error, raw) ?? res.badRequest(message)), after: DONE };
  }
  // unmatched requests run the chain of the value that registered notFound(), if any
  const route = found.route ?? rt.notFound;
  if (!route) {
    const nf = errors?.[404] ?? rt.options.notFound;
    return { response: headless(isHead, nf ? await nf(raw) : res.notFound()), after: DONE };
  }

  let bodyP: Promise<string> | undefined; // the body is read once; bodyJson/bodyText/validation share it
  let cached: string | undefined;
  const bodyText = () => (bodyP ??= raw.text().then((t) => (cached = t)));
  const queries = () =>
    Object.fromEntries([...new Set(getUrl().searchParams.keys())].map((k) => [k, getUrl().searchParams.getAll(k)]));
  const req: Record<string, unknown> = {
    // after the body was read, a fresh Request rebuilt from the cached text (its body can be read again)
    raw: () => (raw.bodyUsed && cached !== undefined ? new Request(raw, { body: cached }) : raw),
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
    bodyJson: () => bodyText().then(parseJson),
    bodyText,
  };
  const { requestSchema: schema, responseSchema, handler } = route.rec.spec;

  const defers: ((r: Response) => MaybePromise<void>)[] = [];
  const defer = (fn: (r: Response) => MaybePromise<void>) => void defers.push(fn);
  const ctxAt = (env: object) => ({ env, req, res, log: getLog, defer, withReq });

  // After every step: validate (params, query, body), then the handler.
  const endpoint = async (): Promise<Response> => {
    if (schema?.params) {
      req.validatedParams = await validate(schema.params, { ...params }, 'params');
    }
    if (schema?.query) {
      // a key given once is a string, given several times a string[]
      const q = Object.fromEntries(Object.entries(queries()).map(([k, v]) => [k, v.length === 1 ? v[0] : v]));
      req.validatedQuery = await validate(schema.query, q, 'query');
    }
    if (schema?.body) {
      const invalid = () => Promise.reject(new KoriValidationError('body', [{ message: 'Body is not valid JSON' }]));
      const json = await bodyText().then(parseJson).catch(invalid);
      req.validatedBody = await validate(schema.body, json, 'body');
    }
    const out = await handler(ctxAt(route.env));
    const where = `${route.rec.method} ${route.rec.path}`;
    if (!(out instanceof Response)) {
      throw new KoriError(`Kori: handler for ${where} did not return a Response`);
    }
    const strict = (rt.options.responseValidation ?? 'strict') === 'strict';
    return responseSchema && strict ? checkResponse(out, responseSchema, where) : out;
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
    return fallback(error, getLog(), errors, raw);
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
      const out = await op.fn(ctxAt(env)); // each step sees the env as of its position
      if (out instanceof Response) {
        return out; // reject: later steps and the handler do not run
      }
      if (!isAdd(out, 'req') && out !== undefined) {
        throw stepError(op, ' returned neither ctx.withReq(...), a Response nor nothing');
      }
      for (const k of out ? Object.keys(out.value) : []) {
        const clash = RESERVED.has(k)
          ? `withReq key "${k}" shadows a built-in request member`
          : k in req && `request key "${k}" already provided in this chain`;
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

// Runtime response check. reply() remembers its body so it need not be re-parsed.
const REPLIED = new WeakMap<Response, unknown>();
async function checkResponse(out: Response, rs: Record<string, StandardSchema>, where: string): Promise<Response> {
  const schema = rs[String(out.status)];
  if (!schema) {
    throw new KoriError(`Kori: ${where} answered ${out.status}, which its responseSchema does not declare`);
  }
  if (out.body === null) {
    return out;
  }
  const replied = REPLIED.has(out);
  const body: unknown = replied
    ? REPLIED.get(out)
    : await out
        .clone()
        .json()
        .catch(() => undefined);
  const r = await schema['~standard'].validate(body);
  if (r.issues) {
    throw new KoriError(`Kori: ${where}: ${out.status} body does not match its responseSchema`);
  }
  const text = JSON.stringify(r.value);
  // output unchanged: send the original Response
  return replied && text === JSON.stringify(body) ? out : new Response(text, out);
}
/** The schema output, as a validated* member of ctx.req. */
async function validate(s: StandardSchema, value: unknown, where: 'body' | 'query' | 'params') {
  const r = await s['~standard'].validate(value);
  if (r.issues) {
    throw new KoriValidationError(where, r.issues);
  }
  return () => r.value;
}
async function fallback(error: unknown, log: Logger, errors: KoriOptions['errors'], raw: Request): Promise<Response> {
  if (error instanceof KoriValidationError && errors?.[400]) {
    return errors[400](error, raw);
  }
  if (error instanceof HttpError) {
    return Response.json({ error: error.message, ...error.details }, { status: error.status });
  }
  log.error('unhandled error', { error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
  return errors?.[500] ? errors[500](error, raw) : res.internalError();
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
