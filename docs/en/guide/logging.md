# Logging

## ctx.log()

Steps and handlers log with `ctx.log()`. In a request, every line carries the
request's method and path; in `onStart`, it carries `phase: "app"`.

```ts
import { createKori } from '@korix/kori';

const app = createKori().onStart((ctx) => {
  ctx.log().info('starting');
});

app.get('/users/:id', (ctx) => {
  ctx.log().info('get user', { id: ctx.req.param('id') });
  return ctx.res.json({ id: ctx.req.param('id') });
});
```

By default each call writes one JSON line to stdout:

```text
{"level":"info","msg":"starting","phase":"app"}
{"level":"info","msg":"get user","method":"GET","path":"/users/1","id":"1"}
```

## The Logger interface

Kori core only defines the interface and that plain console logger. A logger
has `debug`, `info`, `warn` and `error` (each `(msg, data?)`) and
`child(fields)`, which returns a logger that adds `fields` to every line.
`createKori({ logger })` takes a factory: a function from fields to a `Logger`.
Kori calls it with the request's fields (or `phase: "app"`).

```ts
import { createKori, type Logger, type LoggerFactory } from '@korix/kori';

const lines: unknown[] = [];

const memoryLogger: LoggerFactory = (fields) => {
  const write =
    (level: string) => (msg: string, data?: Record<string, unknown>) => {
      lines.push({ level, msg, ...fields, ...data });
    };
  const logger: Logger = {
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    child: (more) => memoryLogger({ ...fields, ...more }),
  };
  return logger;
};

const app = createKori({ logger: memoryLogger });
```

Any logging library can be plugged in this way.

## @korix/logger

`@korix/logger` is a structured logger with a level filter, JSON or pretty
output and error serialization.

```ts
import { createKori } from '@korix/kori';
import { createLogger, prettyReporter } from '@korix/logger';

const app = createKori({
  logger: createLogger({
    level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
    bindings: { service: 'api' },
    reporter:
      process.env.NODE_ENV === 'production' ? undefined : prettyReporter(),
  }),
});

app.get('/users/:id', (ctx) => {
  ctx.log().info('get user', { id: ctx.req.param('id') });
  return ctx.res.json({ id: ctx.req.param('id') });
});
```

```text
{"time":1797178934231,"level":"info","msg":"get user","service":"api","method":"GET","path":"/users/1","id":"1"}
16:22:14.233 INFO get user service=api method=GET path=/users/1 id=1
```

The first line is the default `jsonReporter()` (production); the second is
`prettyReporter()`. Errors in the data (at any depth, or under `error`) are
serialized with their name, message, stack and cause. See the package
[README](https://github.com/bufferings/kori/tree/main/packages/logger) for all
options.

## Request-scoped logging on Node.js

`alsLogging()` from `@korix/nodejs-server` keeps the request's log fields in
`AsyncLocalStorage`, so code below a handler can log with the request's fields
without being passed `ctx`:

```ts
import { createKori } from '@korix/kori';
import { alsLogging } from '@korix/nodejs-server';

const logging = alsLogging();

function findUser(id: string) {
  logging.currentLog().info('db lookup', { id });
  return { id };
}

const app = createKori({ ...logging.options });

app.get('/users/:id', (ctx) => {
  logging.annotate({ userId: ctx.req.param('id') });
  ctx.log().info('get user');
  return ctx.res.json(findUser(ctx.req.param('id')));
});
```

```text
{"level":"info","msg":"get user","traceId":"t-123","userId":"1","method":"GET","path":"/users/1"}
{"level":"info","msg":"db lookup","traceId":"t-123","userId":"1","id":"1"}
```

- Every request gets a `traceId`: its `x-trace-id` header, or a random UUID.
- `annotate(fields)` adds fields to every later line of the current request.
- `logging.options` holds `logger` and `wrapRequest`; spread it into
  `createKori`. To combine its `wrapRequest` with another one, see
  [HTTP](./http#request-wrappers).
- To write the lines with a `@korix/logger` reporter, pass
  `alsLogging({ sink: toSink(jsonReporter()) })` (`toSink` and `jsonReporter`
  from `@korix/logger`).

## Route table {#route-table}

`createKori({ routeTable: true })` logs one line per route at `ready()`, with
the steps it runs and where it was registered:

```text
{"level":"info","msg":"route","phase":"app","method":"GET","path":"/me","steps":["onRequest(requireUser)","audit.onRequest(<anonymous app.ts:3:41>)"],"where":"app.ts:8:47"}
```

A step's label is its function name, or `<anonymous file:line:col>` for an
anonymous function; a plugin's steps are prefixed with the plugin name. The
same information is available as data from `(await app.ready()).routes()`.
