# ルーティング

## メソッド

値には、HTTPメソッドごとに `get`、`post`、`put`、`patch`、`delete`、`options` のメソッドがあります。どれもパスと、ハンドラーまたはルート定義（スキーマつき。[バリデーション](./validation) を参照）を受け取ります。

```ts
import { createKori } from '@korix/kori';

const app = createKori();

app.get('/items', (ctx) => ctx.res.json([]));
app.post('/items', (ctx) => ctx.res.json({ created: true }, 201));
app.put('/items/:id', (ctx) => ctx.res.empty());
app.patch('/items/:id', (ctx) => ctx.res.empty());
app.delete('/items/:id', (ctx) => ctx.res.empty());
app.options('/items', (ctx) =>
  ctx.res.empty(204, { allow: 'GET, POST, OPTIONS' }),
);
```

ハンドラーは `Response` を返します。よく使うレスポンスは `ctx.res` で作れます。

| ヘルパー                                                               | レスポンス                                    |
| ---------------------------------------------------------------------- | --------------------------------------------- |
| `json(body, status?, headers?)`                                        | JSON（`application/json`）、デフォルトは200   |
| `text(body, status?, headers?)`                                        | `text/plain; charset=utf-8`、デフォルトは200  |
| `empty(status?, headers?)`                                             | ボディなし、デフォルトは204                   |
| `redirect(location, status?)`                                          | リダイレクト、デフォルトは302                 |
| `withHeaders(response, headers)`                                       | ヘッダーを設定した `response` のコピー        |
| `badRequest`, `unauthorized`, `forbidden`, `notFound`, `internalError` | そのステータスの `{ "error": message }`       |
| `reply(status, body)`                                                  | `responseSchema` で宣言したステータスとボディ |

`new Response(stream)` のように、どんな `Response` を返してもかまいません。

## パスパラメータ

`:name` はパラメータ、`:name?` は省略できるパラメータ、`:name{regex}` はパターンに一致しなければならないパラメータです。`ctx.req.param(name)` の型はパスから決まります。パスにない名前はコンパイルが通らず、省略できるパラメータは `string | undefined` になります。

```ts
import { createKori } from '@korix/kori';

const app = createKori();

app.get('/posts/:year/:slug?', (ctx) => {
  const year: string = ctx.req.param('year');
  const slug: string | undefined = ctx.req.param('slug');
  return ctx.res.json({ year, slug });
});

app.get('/files/:name{[a-z]+\\.txt}', (ctx) =>
  ctx.res.text(ctx.req.param('name')),
);
```

パラメータの値はデコード済みの文字列です（`/orgs/a%20b` なら `a b`）。数値に変換したりチェックしたりするには、`params` スキーマを使います（[バリデーション](./validation) を参照）。

リクエストのそのほかの部分：

| メンバー                              | 得られるもの                                  |
| ------------------------------------- | --------------------------------------------- |
| `ctx.req.params()`                    | すべてのパスパラメータ                        |
| `ctx.req.query(name)`, `queries()`    | クエリの値、キーごとの `string[]` で全部      |
| `ctx.req.header(name)`, `headers()`   | ヘッダー、すべてのヘッダー                    |
| `ctx.req.bodyJson()`, `bodyText()`    | ボディ（読み込みは一度だけで、共有される）    |
| `ctx.req.method()`, `path()`, `url()` | メソッド、デコード済みのパス、`URL`           |
| `ctx.req.pathTemplate()`              | ルートのパス（`/orgs/:org/members/:id` など） |
| `ctx.req.raw()`                       | `Request`                                     |

## プレフィックス

`prefix(path)` は、ルートが `path` で始まる値を返します。プレフィックスに含まれるパラメータも、その下のルートで自分のパラメータと同じように型が付きます。

```ts
import { createKori } from '@korix/kori';

const app = createKori();
const org = app.prefix('/orgs/:org');

org.get('/members/:id', (ctx) =>
  ctx.res.json({ org: ctx.req.param('org'), id: ctx.req.param('id') }),
);
```

プレフィックスもほかと同じただの値です。そのあとに足したステップは、そのプレフィックスのルートにだけ効きます。[値とステップ](./values-and-steps) を参照してください。

## マッチング

- 2つのルートがマッチするときは、先に登録したほうが使われます。
- 末尾のスラッシュは無視されます。`/users/42/` は `/users/:id` にマッチします。
- パーセントエンコーディングが壊れているパスには `400 {"error":"Malformed percent-encoding in path"}` を返します。

## Not found

どのルートにもマッチしないリクエストには `404 {"error":"Not Found"}` を返します。自分で応答するには、値に `notFound(handler)` を登録します。そのリクエストはその値のチェーンを通るので、そこにあるステップ（ログや、`onResponse` で付けるCORSヘッダーなど）は404にも効きます。

```ts
import { createKori } from '@korix/kori';

const app = createKori().onResponse((ctx, response) =>
  ctx.res.withHeaders(response, { 'x-app': 'demo' }),
);

app.notFound((ctx) =>
  ctx.res.json(
    { error: `No route for ${ctx.req.method()} ${ctx.req.path()}` },
    404,
  ),
);
```

`notFound` はアプリにひとつだけ登録できます。登録しない場合は、`createKori` の `errors[404]` オプションで404のボディを決められます。こちらはチェーンを通りません（[エラー](./errors) を参照）。パスはルートにマッチしてもメソッドが違うリクエストも、404になります。

## HEAD と OPTIONS

`HEAD` リクエストは、そのパスの `GET` ルートを実行し、ボディを除いたレスポンスを返します。`OPTIONS` には自動では応答しません。`app.options(path, handler)` のルートがあればそれを実行し、なければ404です。CORSのプリフライトには `@korix/cors` を使ってください（[HTTP](./http) を参照）。
