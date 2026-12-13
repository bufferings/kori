# @korix/nodejs-server

Serves a Kori app on Node.js (over [`@hono/node-server`](https://github.com/honojs/node-server)), with graceful
shutdown, and request-scoped logging over `AsyncLocalStorage`. Bun and Deno need no adapter: pass
`(await app.ready()).fetch` to `Bun.serve` / `Deno.serve`.

```typescript
import { createKori } from '@korix/kori';
import { alsLogging, serve } from '@korix/nodejs-server';

const logging = alsLogging();
const app = createKori({ ...logging.options });
app.get('/', (ctx) => {
  logging.currentLog().info('hello'); // works anywhere below the request, without ctx
  return ctx.res.text('Hello, Kori!');
});

const server = await serve(app, { port: 3000 });
```

## `serve(app, options?)`

Calls `app.ready()` (a rejection rejects `serve`; nothing listens) and resolves to `{ port, hostname, close() }` once
listening.

- `port` (default `3000`; `0` picks a free port), `hostname`, `onListen({ port, hostname })`.
- `signals` (default `['SIGINT', 'SIGTERM']`, `false` for none): each runs `close()` once; they are removed after close.
- `close()`: stops accepting connections, lets in-flight requests finish (their keep-alive connections are closed
  after the response, idle ones at once), then runs the app's `close()` (request defers, then onStart defers).
  Idempotent. It never calls `process.exit`: the process ends when nothing else keeps it alive.

## `alsLogging(options?)`

Returns `{ options, currentLog, annotate }`. Spread `options` (`logger` and `wrapRequest`) into `createKori`.
To combine it with another wrapper, pass an array (outer first), e.g.
`wrapRequest: [cors(), logging.options.wrapRequest]` with `cors` from `@korix/cors`.

- Every request gets a `traceId` (its `x-trace-id` header, or a random UUID). `annotate(fields)` adds fields to every
  later line of the current request (a no-op outside one).
- `currentLog()` returns a logger with the current request's fields; outside a request it has none. `ctx.log()` lines
  carry them too.
- `options.sink(line)` receives each line (default: one JSON line per log on stdout).

## License

MIT

## Shutdown and long-lived responses

`close()` (and the first SIGINT/SIGTERM) waits for in-flight responses. A response that never ends (an endless stream or SSE)
keeps it waiting: end such streams from an `onStart` closer, or send the signal a second time, which Node then handles with its
default behaviour (exit). If closing fails after a signal, the error is logged and `process.exitCode` is set to 1.
