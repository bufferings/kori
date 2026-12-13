# プラグイン

プラグインは、まだアプリに付いていないチェーンです。`defineKoriPlugin(name)` は空のプラグインを返します。プラグインはアプリの値と同じメソッド（`onStart`、`onRequest`、`onResponse`、`onError`、ルート、`applyPlugin`）を持ちます。`value.applyPlugin(plugin)` は、プラグインのチェーンを値に足して新しい値を返します。プラグインのステップをその場に書いたのとまったく同じです。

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

プラグインが `withReq` や `withEnv` で足したものは、インラインで書いたステップと同じく、`applyPlugin` より後のルートで型が付きます。プラグインのステップは、`routes()` やルートテーブル（[ログ](./logging#route-table) を参照）で、プラグイン名つき（`request-id.onRequest(...)`）で表示されます。

## プラグインのメソッドは新しい値を返す

アプリの値では、ルートのメソッドはルートを登録して同じ値を返します。プラグインでは、ルートも含めてどのメソッドも **新しい** プラグインを返します。呼び出しはチェーンでつなげてください（または、結果をそれぞれ代入します）。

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

プラグインのルートは、適用した場所からの相対パスです。`app.prefix('/internal').applyPlugin(health)` なら `/internal/health` で配信されます。

## プラグインが必要とするもの

前のステップが足すものを読むプラグインは、`needs<{ env?, req? }>()` でそれを宣言します。すると `applyPlugin` は、それを持つ値の上でしかコンパイルが通りません。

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

`app.applyPlugin(audit)` はコンパイルが通りません。`app` には `user` がないからです。また、プラグインは、値がすでに持っているキーを足すこともできません。

## プラグインの中のプラグイン

プラグインはほかのプラグインを適用でき、アプリは必要なだけプラグインを適用できます。`applyPlugin` は、ほかのステップと同じく新しい値を返します。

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

プラグインのステップは、そのプラグイン自身のルートと、`applyPlugin` が返した値に登録したルートに効きます。ルートを登録するだけのプラグイン（OpenAPIやSwagger UIのプラグインなど）は、返った値を保持せず、文として適用してかまいません。プラグインのステップがどこにも使われなければ、`ready()` はそれを「どのルートにも付いていない」と報告します。
