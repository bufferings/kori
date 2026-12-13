# Plugins

A plugin is a chain that is not attached to an app yet. `defineKoriPlugin(name)`
returns an empty one; it has the same methods as an app value (`onStart`,
`onRequest`, `onResponse`, `onError`, routes, `applyPlugin`).
`value.applyPlugin(plugin)` adds the plugin's chain to the value and returns a
new value, exactly as if its steps had been written there.

```ts
import { createKori, defineKoriPlugin } from '@korix/kori';

const requestId = defineKoriPlugin('request-id')
  .onRequest((ctx) =>
    ctx.withReq({
      requestId: ctx.req.header('x-request-id') ?? crypto.randomUUID(),
    }),
  )
  .onResponse((ctx, response) =>
    ctx.res.withHeaders(response, { 'x-request-id': ctx.req.requestId }),
  );

const app = createKori().applyPlugin(requestId);

app.get('/', (ctx) => ctx.res.json({ requestId: ctx.req.requestId }));
```

What a plugin adds with `withReq` or `withEnv` is typed in the routes after
`applyPlugin`, as for a step written inline. Its steps are labelled with the
plugin's name (`request-id.onRequest(...)`) in `routes()` and in the route
table (see [Logging](./logging#route-table)).

## Plugin methods return new values

On an app value, a route method registers the route and returns the same value.
On a plugin, every method, routes included, returns a **new** plugin, so chain
the calls (or assign each result):

```ts
import { defineKoriPlugin } from '@korix/kori';

// Chained: the plugin has both routes.
export const health = defineKoriPlugin('health')
  .onStart((ctx) => ctx.withEnv({ startedAt: new Date().toISOString() }))
  .get('/health', (ctx) => ctx.res.json({ status: 'ok' }))
  .get('/health/started', (ctx) =>
    ctx.res.json({ startedAt: ctx.env.startedAt }),
  );
```

A plugin's routes are relative to where it is applied:
`app.prefix('/internal').applyPlugin(health)` serves `/internal/health`.

## What a plugin needs

A plugin that reads something an earlier step adds declares it with
`needs<{ env?, req? }>()`. `applyPlugin` then compiles only on a value that has
it:

```ts
import { createKori, defineKoriPlugin } from '@korix/kori';

type User = { id: string };

const audit = defineKoriPlugin('audit')
  .needs<{ req: { user: User } }>()
  .onRequest((ctx) => {
    ctx.defer((response) => {
      ctx
        .log()
        .info('audit', { user: ctx.req.user.id, status: response.status });
    });
  });

const app = createKori();
const authed = app.onRequest((ctx) =>
  // demo only: verify a real token or session here
  ctx.withReq({ user: { id: ctx.req.header('x-user') ?? 'anonymous' } }),
);

authed.applyPlugin(audit).get('/orders', (ctx) => ctx.res.json([]));
```

`app.applyPlugin(audit)` would not compile: `app` has no `user`. A plugin may
also not add a key the value already has.

## Plugins in plugins

A plugin can apply another plugin, and an app can apply as many as it needs.
Each `applyPlugin` returns a new value, like any step:

```ts
import { createKori, defineKoriPlugin } from '@korix/kori';

const timing = defineKoriPlugin('timing').onRequest((ctx) =>
  ctx.withReq({ startedAt: performance.now() }),
);
const serverTiming = defineKoriPlugin('server-timing')
  .applyPlugin(timing)
  .onResponse((ctx, response) =>
    ctx.res.withHeaders(response, {
      'server-timing': `app;dur=${(performance.now() - ctx.req.startedAt).toFixed(1)}`,
    }),
  );

const app = createKori().applyPlugin(serverTiming);
app.get('/', (ctx) => ctx.res.text('ok'));
```

A plugin's steps apply to its own routes and to the routes registered on the
value `applyPlugin` returns. A plugin that only registers routes (such as the
OpenAPI and Swagger UI plugins) can therefore be applied as a statement, without
keeping the returned value. If nothing uses a plugin's steps, `ready()` reports
it as attached to no route.
