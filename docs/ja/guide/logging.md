# ログ

## ctx.log()

ステップとハンドラーは `ctx.log()` でログを出します。リクエストの中では、どの行にもリクエストのメソッドとパスが付きます。`onStart` の中では `phase: "app"` が付きます。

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

デフォルトでは、呼び出しごとにJSONを1行、標準出力に書きます。

```text
{"level":"info","msg":"starting","phase":"app"}
{"level":"info","msg":"get user","method":"GET","path":"/users/1","id":"1"}
```

## Logger インターフェース

Koriのコアが定義しているのは、インターフェースとこのシンプルなコンソールロガーだけです。ロガーは `debug`、`info`、`warn`、`error`（どれも `(msg, data?)`）と、`child(fields)` を持ちます。`child(fields)` は、すべての行に `fields` を足すロガーを返します。`createKori({ logger })` に渡すのはファクトリー、つまりフィールドから `Logger` を作る関数です。Koriはこれをリクエストのフィールド（または `phase: "app"`）で呼びます。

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

この形で、どんなログライブラリでもつなげられます。

## @korix/logger

`@korix/logger` は、ログレベルによるフィルター、JSONまたは読みやすい形式の出力、エラーのシリアライズを備えた構造化ロガーです。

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

1行目はデフォルトの `jsonReporter()`（本番）、2行目は `prettyReporter()` の出力です。データに含まれるエラー（どの深さでも、`error` キーの下でも）は、名前、メッセージ、スタック、causeつきでシリアライズされます。すべてのオプションはパッケージの [README](https://github.com/bufferings/kori/tree/main/packages/logger) を参照してください。

## Node.jsでのリクエスト単位のログ

`@korix/nodejs-server` の `alsLogging()` は、リクエストのログフィールドを `AsyncLocalStorage` に保持します。そのため、ハンドラーから呼ばれるコードでも、`ctx` を渡さずにリクエストのフィールドつきでログを出せます。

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

- どのリクエストにも `traceId` が付きます。`x-trace-id` ヘッダーの値か、なければランダムなUUIDです。
- `annotate(fields)` は、現在のリクエストでそれ以降に出るすべての行にフィールドを足します。
- `logging.options` は `logger` と `wrapRequest` を持っています。`createKori` に展開して渡してください。その `wrapRequest` をほかのものと組み合わせる方法は [HTTP](./http#request-wrappers) を参照してください。
- `@korix/logger` のレポーターで書き出すには、`alsLogging({ sink: toSink(jsonReporter()) })` のように渡します（`toSink` と `jsonReporter` は `@korix/logger` から）。

## ルートテーブル {#route-table}

`createKori({ routeTable: true })` にすると、`ready()` のときにルートごとに1行、実行するステップと登録した場所をログに出します。

```text
{"level":"info","msg":"route","phase":"app","method":"GET","path":"/me","steps":["onRequest(requireUser)","audit.onRequest(<anonymous app.ts:3:41>)"],"where":"app.ts:8:47"}
```

ステップのラベルは関数名で、無名関数なら `<anonymous file:line:col>` です。プラグインのステップには、プラグイン名が前に付きます。同じ情報は `(await app.ready()).routes()` でデータとしても取れます。
