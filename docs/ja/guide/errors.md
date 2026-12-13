# エラー

## デフォルトの応答

自分でエラー処理を書かない場合、Koriは次のように応答します。

| 起きたこと                             | ステータス | ボディ                                                       |
| -------------------------------------- | ---------- | ------------------------------------------------------------ |
| `throw new HttpError(status, message)` | status     | `{ "error": message, ...details }`                           |
| リクエストのバリデーション失敗         | 400        | `{ "error": "Invalid body", "in": "body", "issues": [...] }` |
| どのルートにもマッチしない             | 404        | `{ "error": "Not Found" }`                                   |
| それ以外のエラー                       | 500        | `{ "error": "Internal Server Error" }`（エラーはログに出る） |

想定外のエラーのメッセージはクライアントには送らず、ログに出します。

## HttpError

リクエストの処理中ならどこで（ステップ、ハンドラー、そこから呼んだ関数）`HttpError` を投げても、そのステータスで応答します。3つ目の引数を渡すと、ボディにフィールドを足せます。

```ts
import { createKori, HttpError } from '@korix/kori';

const app = createKori();

app.post('/users/:id/follow', (ctx) => {
  if (ctx.req.param('id') === 'me') {
    throw new HttpError(409, 'Cannot follow yourself', { id: 'me' });
  }
  return ctx.res.empty();
});
```

```text
409 {"error":"Cannot follow yourself","id":"me"}
```

## onError

`onError(fn)` は、チェーンでそれより **後** に書かれたもの、つまり後続のステップとハンドラーが投げたエラーを扱います。`Response` を返せばそれで応答し、何も返さなければエラーをひとつ外側（その前に書かれた）の `onError` へ、最後はデフォルトの応答へ渡します。ほかのステップと同じく、`onError` が効くのは、それが返した値のルートだけです。

```ts
import { createKori, HttpError } from '@korix/kori';

class NotFoundError extends Error {}

const app = createKori().onError((ctx, error) => {
  if (error instanceof NotFoundError) {
    return ctx.res.notFound(error.message);
  }
  // anything else: not handled here
});

app.get('/books/:id', (ctx) => {
  if (ctx.req.param('id') !== '1') {
    throw new NotFoundError(`No book ${ctx.req.param('id')}`);
  }
  return ctx.res.json({ id: '1', title: 'Kori' });
});

app.get('/teapot', () => {
  throw new HttpError(418, "I'm a teapot");
});
```

`GET /books/2` は `404 {"error":"No book 2"}` を返します。`GET /teapot` はこの `onError` では扱わないので、デフォルトの `418 {"error":"I'm a teapot"}` になります。

## errors オプション

Kori自身が作るボディを変えるには、`createKori` に `errors` を渡します。それぞれの関数はリクエストを受け取り、`Response` を返します。

- `400(error, request)`：リクエストのバリデーションに失敗したとき、またはパスのパーセントエンコーディングが壊れているとき。`error` は `message`、`in`、`issues` を持つ `KoriValidationError` です。
- `404(request)`：どのルートにもマッチせず、どの値にも `notFound(handler)` が登録されていないとき。
- `500(error, request)`：どの `onError` も応答せず、`HttpError` でもないエラーのとき。これが呼ばれる前に、エラーはログに出ています。

```ts
import { createKori } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';

const app = createKori({
  validator: stdSchemaValidator(),
  errors: {
    400: (error) =>
      Response.json(
        { code: 'INVALID_REQUEST', where: error.in, details: error.issues },
        { status: 400 },
      ),
    404: (request) =>
      Response.json(
        { code: 'NOT_FOUND', path: new URL(request.url).pathname },
        { status: 404 },
      ),
    500: () => Response.json({ code: 'INTERNAL' }, { status: 500 }),
  },
});
```

これらが呼ばれるのは、先に応答した `onError` がないときだけです。これらの関数自体が例外を投げた場合は、デフォルトの500を返し、失敗をログに出します。

## 宣言されたステータス {#declared-statuses}

リクエストを拒否するステップは、たいてい401のような独自のステータスで応答します。そのステップを `withResponses(step, responses)` で包むと、そのステータスを宣言できます。するとそのステップを実行するすべてのルートで、

- `ctx.res.reply` と `ctx.can.fail` にそのステータスの型が付き、
- そのボディが、ルート自身の `responseSchema` と同じようにチェックされ、
- OpenAPIドキュメントにも載ります（[OpenAPI](./openapi) を参照）。

`ctx.can.fail(status, body)` は、宣言されたステータスでリクエストを終わらせます。例外を投げるので、`Response` を返せない深いヘルパー関数の中からでも使えます。`KoriCan<404>` と型を付けたヘルパーは、404を宣言しているルートならどの `ctx.can` でも受け取れます。

```ts
import { createKori, type KoriCan, withResponses } from '@korix/kori';
import { stdSchemaValidator } from '@korix/std-schema-adapter';
import { z } from 'zod';

const ErrorBody = z.object({ error: z.string() });
const User = z.object({ id: z.string(), name: z.string() });

const users = new Map([['u1', { id: 'u1', name: 'Mitz' }]]);

const requireUser = withResponses(
  (ctx) => {
    // demo only: verify a real token or session here
    const userId = ctx.req.header('x-user-id');
    if (!userId) {
      return ctx.res.reply(401, { error: 'Sign in first' });
    }
    return ctx.withReq({ userId });
  },
  { '401': ErrorBody },
);

function findUser(can: KoriCan<404>, id: string) {
  const user = users.get(id);
  if (!user) {
    can.fail(404, { error: 'No such user' });
  }
  return user;
}

const app = createKori({ validator: stdSchemaValidator() });
const authed = app.onRequest(requireUser);

authed.get('/users/:id', {
  responseSchema: { '200': User, '404': ErrorBody },
  handler: (ctx) => ctx.res.reply(200, findUser(ctx.can, ctx.req.param('id'))),
});
```

```text
GET /users/u1                     -> 401 {"error":"Sign in first"}
GET /users/u1  (x-user-id: u1)    -> 200 {"id":"u1","name":"Mitz"}
GET /users/u2  (x-user-id: u1)    -> 404 {"error":"No such user"}
```

ルートが200と404を宣言し、ステップが401を足しています。そのため `ctx.res.reply(401, ...)` は、ステップの中でも、その後のすべてのルートでもコンパイルが通ります。どちらも宣言していないステータスは、`ctx.res.reply` でも `ctx.can.fail` でもコンパイルが通りません。ボディは、どの方法で作ったレスポンスでも、実行時に宣言したスキーマでチェックされます。

`withResponses` は同じ名前の新しい関数を返します。包まれた元の関数はそのままで、何も宣言しません。
