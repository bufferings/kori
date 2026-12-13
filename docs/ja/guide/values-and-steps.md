# 値とステップ

Koriのアプリは **値** で組み立てます。`createKori()` が返す値を、ルート値（すべての値の元になる値）と呼びます。値に対してステップのメソッド（`onStart`、`onRequest`、`onResponse`、`onError`）や `prefix` を呼ぶと、チェーンがひとつ伸びた **新しい** 値が返り、呼んだ側の値は変わりません。ルートは、登録された値のチェーンを、ステップが書かれた順にそのまま実行します。ルートの `ctx` の型も、同じチェーンから計算されます。

```ts
import { createKori } from '@korix/kori';

const app = createKori();
const timed = app.onRequest((ctx) => ctx.withReq({ startedAt: Date.now() }));

timed.get('/slow', (ctx) => ctx.res.json({ startedAt: ctx.req.startedAt }));
app.get('/fast', (ctx) => ctx.res.text('no step here'));
```

`/slow` はステップを実行しますが、`/fast` は実行しません。`/fast` には `ctx.req.startedAt` もありません。グローバルなミドルウェアの一覧を頭に置いておく必要はなく、ルートが何を実行するかは、その値を見ればわかります。

## ステップ

| メソッド         | 実行されるとき                           | 返せるもの                                         |
| ---------------- | ---------------------------------------- | -------------------------------------------------- |
| `onStart(fn)`    | `ready()` のときに一度                   | `ctx.withEnv({...})` か、何も返さない              |
| `onRequest(fn)`  | リクエストごと、ハンドラーの前           | `ctx.withReq({...})`、`Response`、何も返さない     |
| `onResponse(fn)` | リクエストごと、後続が返したレスポンスに | 差し替える `Response` か、何も返さない             |
| `onError(fn)`    | 後続が例外を投げたとき                   | 応答する `Response` か、何も返さない（外側へ渡す） |
| `prefix(path)`   | -                                        | （ステップではない）新しい値のルートにパスを前置   |

どれも新しい値を返すので、その値を保持してください。変数に代入するか、次の呼び出しをチェーンでつなげます。

## onStart と ctx.withEnv

`onStart` は、アプリの起動時、最初のリクエストより前に一度だけ実行されます。`ctx.withEnv({...})` を返すとアプリの `env` に値を足せます。`ctx.defer(fn)` で後片付けを登録すると、`close()` のときに（後に登録したものから）実行されます。

```ts
import { createKori } from '@korix/kori';

type Db = { query(sql: string): Promise<unknown[]>; end(): Promise<void> };
declare function connect(url: string): Promise<Db>;

const app = createKori().onStart(async (ctx) => {
  const db = await connect('postgres://localhost/app');
  ctx.defer(() => db.end());
  return ctx.withEnv({ db });
});

app.get('/users', async (ctx) =>
  ctx.res.json(await ctx.env.db.query('select * from users')),
);
```

`onStart` が足した env は、それより後に書かれたステップから見えます。どのルートにも使われない値の `onStart` は、ほかのステップと同じく「どこにも付いていない」ステップです（[後述](#not-kept)）。`ready()` が失敗するか、`unattached: 'warn'` のときはそのステップが飛ばされます。

## onRequest と ctx.withReq

`onRequest` はハンドラーの前に実行され、次の3つのどれかをします。

- `ctx.withReq({...})` を返し、それ以降のすべてに向けて `ctx.req` に値を足す
- `Response` を返して、その場で応答する（以降のステップとハンドラーは実行されない）
- 何も返さず、副作用だけを行う

```ts
import { createKori } from '@korix/kori';

const app = createKori();

const authed = app.onRequest((ctx) => {
  // demo only: verify a real token or session here
  const token = ctx.req.header('authorization');
  if (!token) {
    return ctx.res.unauthorized();
  }
  return ctx.withReq({ user: { id: token.replace('Bearer ', '') } });
});

authed.get('/me', (ctx) => ctx.res.json(ctx.req.user));
```

ステップは、どの分岐でも `ctx.withReq(...)` か `Response` を返すか、どの分岐でも何も返さないかのどちらかでなければなりません。ある分岐ではキーを足し、別の分岐では何も返さないステップはコンパイルが通らないので、型の上で `ctx.req` にあるキーは、実行時にも必ずあります。`withReq` では、チェーンにすでにあるキーや、`ctx.req` の組み込みメンバー（`param`、`header`、`validatedBody` など）と同じ名前は足せません。

### 単独で書くステップ

チェーンとは別に定義するステップは、`Ctx<Env, Req>` でコンテキストの型を書きます。少なくともそれだけを持つチェーンになら、どこにでも付けられます。

```ts
import { createKori, type Ctx } from '@korix/kori';

type User = { id: string; role: 'admin' | 'member' };

function requireAdmin(ctx: Ctx<object, { user: User }>) {
  if (ctx.req.user.role !== 'admin') {
    return ctx.res.forbidden();
  }
}

const app = createKori();
const authed = app.onRequest((ctx) =>
  ctx.withReq({ user: { id: 'u1', role: 'member' } satisfies User }),
);

authed
  .prefix('/admin')
  .onRequest(requireAdmin)
  .get('/stats', (ctx) => ctx.res.json({ by: ctx.req.user.id }));
```

`app.onRequest(requireAdmin)` はコンパイルが通りません。`app` には `user` がないからです。

## onResponse と onError

`onResponse` と `onError` は、それより **後** に書かれたもの、つまり後続のステップとハンドラーに効きます。チェーンの先頭に書けば、その下のすべてのルートが対象になります。

```ts
import { createKori } from '@korix/kori';

const app = createKori()
  .onResponse((ctx, response) =>
    ctx.res.withHeaders(response, { 'x-powered-by': 'kori' }),
  )
  .onError((ctx, error) => {
    ctx.log().error('request failed', { error: String(error) });
    return ctx.res.json({ error: 'Something went wrong' }, 500);
  });

app.get('/boom', () => {
  throw new Error('boom');
});
```

`GET /boom` は `x-powered-by` ヘッダーつきで 500 `{"error":"Something went wrong"}` を返します。`onError` が応答し、その前に書かれた `onResponse` がその応答を受け取るからです。複数ある場合は、いちばん内側（最後に書いたもの）から実行されます。何も返さない `onError` はエラーをひとつ外側へ渡し、最後はデフォルトの応答になります（[エラー](./errors) を参照）。

## ctx.defer

ステップやハンドラーで `ctx.defer(fn)` を呼ぶと、レスポンスが確定したあとに `fn` が実行されます。ステップが応答を返して打ち切った場合や、エラーになった場合も同じです。後に登録したものから実行され、送られたレスポンスを受け取ります。

```ts
import { createKori } from '@korix/kori';

const app = createKori().onRequest((ctx) => {
  const started = Date.now();
  ctx.defer((response) => {
    ctx
      .log()
      .info('done', { status: response.status, ms: Date.now() - started });
  });
});

app.get('/', (ctx) => ctx.res.text('ok'));
```

起動したアプリの `close()` は、処理中のリクエストとその `defer` を待ってから、`onStart` の後片付けを実行します。

## 戻り値を保持しなかったとき {#not-kept}

メソッドはどれも新しい値を返すので、保持しなかった値は何もしません。

```ts no-check
const app = createKori();
app.onRequest(requireUser); // the returned value is dropped
app.get('/me', (ctx) => ctx.res.json(ctx.req.user));
```

Koriはこれを2か所で見つけます。

- **型。** `/me` は `user` を持たない `app` に登録しているので、`ctx.req.user` はコンパイルが通りません。
- **`ready()`。** どのルートにも使われないステップがあると、`ready()` はそのステップを挙げて失敗します。

  ```text
  KoriError: Kori: attached to no route (the value it returned was never used to register a route):
    - onRequest(requireUser) at index.ts:2:5
  ```

  `createKori({ unattached: 'warn' })` にすると、失敗ではなく警告のログになります。

オプションの [`@korix/eslint-plugin`](https://github.com/bufferings/kori/tree/main/packages/eslint-plugin) を使うと、編集中に知らせてくれます。`no-discarded-value` ルールは、`onStart`、`onRequest`、`onResponse`、`onError`、`prefix` の呼び出し結果が捨てられている箇所を報告します。

```js
// eslint.config.js
import korix from '@korix/eslint-plugin';

export default [korix.configs.recommended];
```

## ready()

`app.ready()` は、アプリ全体を封印し（以後ステップもルートも追加できません）、チェックを行い（使われていないステップ、バリデーターが必要なルート、[`requireOneOf`](./http#require-one-of) のような `onStart` でのチェック）、`onStart` のステップを実行して、起動したアプリ `{ fetch, close, routes }` を返します。アプリのどの値で呼んでもよく、もう一度呼ぶと同じPromiseが返ります。`@korix/nodejs-server` の `serve()` は、これを代わりに呼びます。
