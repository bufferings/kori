# @korix/std-schema-openapi-plugin

## 0.5.0

### Minor Changes

- [#228](https://github.com/bufferings/kori/pull/228) [`d8b3371`](https://github.com/bufferings/kori/commit/d8b3371ae0bb056b1b45cfcd0be3818999f1cc1b) Thanks [@bufferings](https://github.com/bufferings)! - **Breaking: the whole API was rewritten.** There is no migration path from 0.4; start from the guide at
  https://bufferings.github.io/kori and the examples in
  https://github.com/bufferings/kori/tree/main/packages/example.

  Node.js 22.12 or later is required (`engines.node >= 22.12.0`, as Hono 5 needs); Node 20 is no longer supported.

  - An app is built from immutable values. `createKori()` returns the root value; each step method (`onStart`,
    `onRequest`, `onResponse`, `onError`) and `prefix` returns a new value and leaves the one it was called on
    unchanged, so a route runs exactly the chain of the value it was registered on. A step adds to the request context
    by returning `ctx.withReq(...)`; there is no `next()` middleware.
  - `await app.ready()` checks the app and returns `{ fetch, close, routes }`. Pass `fetch` to any runtime that takes a
    Web standard `(request) => Response` handler, or use `serve(app)` from `@korix/nodejs-server` on Node.js.
  - Validation is passed in with `createKori({ validator })`, for example `stdSchemaValidator()` from
    `@korix/std-schema-adapter`. Steps declare the statuses they answer with `withResponses`, which are typed, checked
    and listed in the OpenAPI document.
  - Packages: `@korix/kori` (core), `@korix/std-schema-adapter` (Standard Schema validation), `@korix/openapi-plugin`
    (OpenAPI 3.1 document with a converter of your choice), `@korix/std-schema-openapi-plugin` (converter for Standard
    JSON Schema), `@korix/openapi-swagger-ui-plugin` (Swagger UI), `@korix/nodejs-server` (Node.js server with graceful
    shutdown and request logging), and three new packages: `@korix/logger` (structured logger), `@korix/cors` (CORS) and
    `@korix/eslint-plugin` (a lint rule for dropped values, for ESLint and Oxlint).

### Patch Changes

- Updated dependencies [[`cd0f1b2`](https://github.com/bufferings/kori/commit/cd0f1b2a86c290cd2163f22e9856b17b0e08f974), [`d8b3371`](https://github.com/bufferings/kori/commit/d8b3371ae0bb056b1b45cfcd0be3818999f1cc1b)]:
  - @korix/kori@0.5.0
  - @korix/openapi-plugin@0.5.0

## 0.4.0

### Minor Changes

- [#165](https://github.com/bufferings/kori/pull/165) [`b52c49d`](https://github.com/bufferings/kori/commit/b52c49d4ab75b4d38ee33ca4b0e2e955d3772309) Thanks [@bufferings](https://github.com/bufferings)! - Complete core framework features
  - Routing, handler context, and plugin system
  - OpenAPI document generation and Swagger UI
  - Standard Schema validation support

### Patch Changes

- Updated dependencies [[`b52c49d`](https://github.com/bufferings/kori/commit/b52c49d4ab75b4d38ee33ca4b0e2e955d3772309)]:
  - @korix/kori@0.4.0
  - @korix/openapi-plugin@0.4.0
