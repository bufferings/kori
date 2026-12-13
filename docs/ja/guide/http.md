# HTTP

このページでは、ルートの中ではなくリクエストのまわりで起きることを扱います。リクエストのラッパー、CORS、そしてすべてのルートが保護されていることを起動時に確かめるチェックです。

## リクエストのラッパー {#request-wrappers}

`createKori({ wrapRequest })` には、すべてのリクエストを包む関数を渡します。この関数は `Request` と `run` を受け取り、`run()` を（一度だけ）呼んでKoriの応答を得て、`Response` を返します。`run()` を呼ばずに自分で応答してもかまいません。ラッパーはどのルートにもマッチしないリクエストも含めてすべてのリクエストを見ますが、`ctx` やその型は変えられません。それにはステップを使います。

```ts
import { createKori, type WrapRequest } from '@korix/kori';

const timing: WrapRequest = async (request, run) => {
  const started = performance.now();
  const response = await run();
  const copy = new Response(response.body, response);
  copy.headers.set(
    'server-timing',
    `total;dur=${(performance.now() - started).toFixed(1)}`,
  );
  return copy;
};

const app = createKori({ wrapRequest: timing });
```

ラッパーを複数使うときは配列で渡します。外側から順に実行され、`[a, b]` なら `a` が `b` を包み、`b` がリクエストを包みます。

```ts
import { cors } from '@korix/cors';
import { createKori, type WrapRequest } from '@korix/kori';
import { alsLogging } from '@korix/nodejs-server';

declare const timing: WrapRequest;

const logging = alsLogging();

const app = createKori({
  logger: logging.options.logger,
  wrapRequest: [
    cors({ origin: ['https://app.example.com'] }),
    logging.options.wrapRequest,
    timing,
  ],
});
```

この例では、`cors` がほかより先にプリフライトリクエストに応答し、内側のラッパーが返したものにCORSヘッダーを足します。

## CORS

`@korix/cors` はリクエストのラッパーです。

```bash
npm install @korix/cors
```

```ts
import { cors } from '@korix/cors';
import { createKori } from '@korix/kori';

const app = createKori({
  wrapRequest: cors({
    origin: ['https://app.example.com'],
    credentials: true,
    maxAge: 600,
  }),
});

app.get('/me', (ctx) => ctx.res.json({ id: 1 }));
```

- プリフライト（`Origin` と `Access-Control-Request-Method` を持つ `OPTIONS`）には、ラッパーが `204` で応答し、ルートは実行されません。
- 許可したオリジンへのほかのレスポンスには、`Access-Control-Allow-Origin`（と設定したそのほかのCORSヘッダー）が付きます。Kori自身の404や500の応答も同じです。応答がオリジンによって変わるときは `Vary: Origin` を足します。
- `origin` には `'*'`（デフォルト）、ひとつのオリジン、リスト、`(origin) => boolean` の関数のどれかを渡します。`credentials: true` には明示的な `origin` が必要です。

すべてのオプションはパッケージの [README](https://github.com/bufferings/kori/tree/main/packages/cors) を参照してください。

## requireOneOf：デフォルトで拒否 {#require-one-of}

`requireUser` のようなガードが守るのは、それより後に登録したルートだけです。間違った値に登録したルートは、レビューで見落としがちです。`requireOneOf(steps, { public })` は `onStart` のステップで、指定したステップをどれも実行せず、publicとしても挙げられていないルートがあると、`ready()` を失敗させます。

```ts
import { createKori, type Ctx, requireOneOf } from '@korix/kori';

function requireUser(ctx: Ctx<object, object>) {
  // demo only: verify a real token or session here
  if (!ctx.req.header('authorization')) {
    return ctx.res.unauthorized();
  }
}

const app = createKori().onStart(
  requireOneOf([requireUser], { public: ['GET /health', 'POST /login'] }),
);

app.get('/health', (ctx) => ctx.res.text('ok'));
app.post('/login', (ctx) => ctx.res.text('ok'));
app.get('/admin/stats', (ctx) => ctx.res.text('oops: no guard'));

app.onRequest(requireUser).get('/me', (ctx) => ctx.res.text('ok'));
```

```text
KoriError: Kori: requireOneOf(requireUser) failed:
  - GET /admin/stats (index.ts:15:5) runs none of them and is not public
```

- `steps` には、`onRequest` に渡すのと同じ関数の値を渡します（`withResponses` で作ったコピーは、元の関数として数えます）。
- `public` の各項目は `'METHOD /path'` の形で、パスは登録されたとおりのフルパスです。どのルートにもマッチしない項目も失敗になるので、リストが古いまま残ることはありません。
- チェックの対象は、その下のルートだけではなく、アプリのすべてのルートです。ほかの `onStart` と同じく、どこかのルートが使う値に付けなければなりません。`createKori()` が返す値（ルート値）に付けてください。すべてのルートがこの値を使います。
- `createKori({ unattached: 'warn' })` のときは、どのルートも使わない値に付けた `requireOneOf` はログの警告になるだけです。チェックは実行されず、ガードのないルートもそのまま配信されます。デフォルト（`'error'`）なら `ready()` が失敗します。
- プラグインが追加するルートもチェックの対象です。OpenAPIとSwagger UIのプラグインを使うときは、そのルートを `public` に挙げます。ドキュメント、Swagger UIのページ、そのアセットファイルひとつひとつです（[OpenAPI](./openapi#with-require-one-of) を参照）。足りないルートは `ready()` のエラーにすべて出ます。
