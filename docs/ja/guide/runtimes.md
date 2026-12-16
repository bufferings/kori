# ランタイム

`await app.ready()` はアプリを起動し、`{ fetch, close, routes }` を返します。`fetch(request)` はWebの `Request` を受け取って `Promise<Response>` を返す関数で、多くのJavaScriptランタイムはこれをそのまま配信できます。

## Node.js

`@korix/nodejs-server` は、Node.js 22.12以降でアプリを配信します。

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

`serve(app, options)` は `app.ready()` を呼び（失敗すれば `serve` もrejectされ、何もリッスンしません）、サーバーがリッスンを始めた時点で解決します。オプションは `port`（デフォルトは `3000`、`0` なら空いているポート）、`hostname`、`onListen`、`signals` です。

### グレースフルシャットダウン

デフォルトでは、`SIGINT` と `SIGTERM` でサーバーを一度だけ閉じます。`server.close()` も同じことをします。

1. 新しい接続を受け付けるのをやめ、
2. 処理中のリクエストが終わるのを待ち、
3. アプリを閉じます。リクエストの `defer`、次に `ctx.defer` で登録した `onStart` の後片付け（後に登録したものから）の順です。

`process.exit` は呼びません。ほかにプロセスを生かしているものがなくなった時点で、プロセスは終わります。シグナルを自分で扱うには `signals: false` を渡します。終わらないレスポンス（終わりのないストリームやServer-Sent Events）があると `close()` は待ち続けるので、そうしたストリームは `onStart` の後片付けで終わらせてください。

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

Workersはリクエストごとにモジュールの `fetch` を呼びます。その中で `app.ready()` を呼んでください。最初のリクエストでアプリを起動し、以後は同じPromiseを返します。`waitUntil` を渡すと、レスポンスを送ったあとも `defer` した関数が動き続けられます。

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

Workersが `env` として渡すバインディングはリクエストごとに届くもので、Koriの `env`（`onStart` が一度だけ作るもの）には含まれません。

## サーバーなしでテストする

`fetch` はサーバーなしでも動くので、テストが簡単に書けます。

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

`close()` が始まったあとの `fetch` は `503 {"error":"Service Unavailable"}` を返します。
