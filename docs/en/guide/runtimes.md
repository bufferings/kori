# Runtimes

`await app.ready()` starts the app and returns `{ fetch, close, routes }`.
`fetch(request)` takes a Web `Request` and returns a `Promise<Response>`, which
is what most JavaScript runtimes serve.

## Node.js

`@korix/nodejs-server` serves the app on Node.js 22.12 or later.

```ts
import { createKori } from '@korix/kori';
import { serve } from '@korix/nodejs-server';

const app = createKori();
app.get('/', (ctx) => ctx.res.text('Hello from Node.js'));

const server = await serve(app, {
  port: 3000,
  onListen: ({ port }) => console.log(`Listening on http://localhost:${port}`),
});
```

`serve(app, options)` calls `app.ready()` (if it fails, `serve` rejects and
nothing listens) and resolves once the server listens. Options: `port`
(default `3000`, `0` picks a free port), `hostname`, `onListen` and `signals`.

### Graceful shutdown

By default, `SIGINT` and `SIGTERM` close the server once. `server.close()` does
the same:

1. it stops accepting connections,
2. lets in-flight requests finish,
3. then closes the app: deferred functions of requests, then the `onStart`
   cleanups registered with `ctx.defer` (last registered first).

It never calls `process.exit`; the process ends when nothing else keeps it
alive. Pass `signals: false` to handle signals yourself. A response that never
ends (an endless stream, server-sent events) keeps `close()` waiting; end such
streams from an `onStart` cleanup.

## Bun

<!-- docs-check prelude
declare const Bun: {
  serve(options: { port: number; fetch(request: Request): Promise<Response> }): unknown;
};
-->

```ts
import { createKori } from '@korix/kori';

const app = createKori();
app.get('/', (ctx) => ctx.res.text('Hello from Bun'));

const server = await app.ready();

Bun.serve({ port: 3000, fetch: server.fetch });
```

## Deno

<!-- docs-check prelude
declare const Deno: {
  serve(options: { port: number }, handler: (request: Request) => Promise<Response>): unknown;
};
-->

```ts
import { createKori } from '@korix/kori';

const app = createKori();
app.get('/', (ctx) => ctx.res.text('Hello from Deno'));

const server = await app.ready();

Deno.serve({ port: 3000 }, server.fetch);
```

## Cloudflare Workers

Workers call a module's `fetch` per request. Call `app.ready()` inside it: it
starts the app on the first request and returns the same promise after that.
Pass `waitUntil`, so that deferred functions keep running after the response is
sent.

<!-- docs-check prelude
type ExecutionContext = { waitUntil(promise: Promise<unknown>): void };
-->

```ts
import { createKori } from '@korix/kori';

const app = createKori();
app.get('/', (ctx) => ctx.res.text('Hello from Workers'));

export default {
  async fetch(request: Request, env: unknown, ctx: ExecutionContext) {
    const server = await app.ready();
    return server.fetch(request, { waitUntil: (p) => ctx.waitUntil(p) });
  },
};
```

The bindings Workers pass as `env` arrive with each request; they are not part of
Kori's `env`, which `onStart` builds once.

## Testing without a server

`fetch` works without any server, which makes tests simple:

```ts
import { createKori } from '@korix/kori';

const app = createKori();
app.get('/hello', (ctx) => ctx.res.json({ message: 'Hello, Kori!' }));

const server = await app.ready();
const response = await server.fetch(new Request('http://localhost/hello'));

console.log(response.status, await response.json());
// 200 { message: 'Hello, Kori!' }

await server.close();
```

After `close()` has begun, `fetch` answers `503 {"error":"Service Unavailable"}`.
