# Kori rewrite: release freeze

While the rewrite is in progress, no package in this repository can be published.
These packages are marked `"private": true` (their `description` says so) and must be made public again in PR 12:

- `@korix/kori`
- `@korix/std-schema-adapter`
- `@korix/openapi-plugin`
- `@korix/std-schema-openapi-plugin`
- `@korix/openapi-swagger-ui-plugin`
- `@korix/nodejs-server`
- `@korix/logger` (new in PR 8)
- `@korix/cors` (new in PR 9)
- `@korix/eslint-plugin` (new in PR 10)

Packages are rebuilt on the new core one PR at a time; until its PR, a package's scripts skip build/typecheck/lint/test
and oxlint ignores it. Rebuilt so far (scripts and lint back on, still private):

- `@korix/kori` (PR 2)
- `@korix/std-schema-adapter` (PR 3: `stdSchemaValidator()` for `createKori({ validator })`)
- `@korix/openapi-plugin` (PR 5: `openApi({ info, converter })`, the OpenAPI 3.1 document from `routes()`)
- `@korix/std-schema-openapi-plugin` (PR 5: `stdSchemaConverter()` and `stdSchemaOpenApi()`, Standard JSON Schema)
- `@korix/openapi-swagger-ui-plugin` (PR 6: `swaggerUi({ path?, openApiPath?, title? })`, bundled swagger-ui-dist assets;
  its routes set `meta.openapi: false`, which `openApi()` leaves out)
- `@korix/nodejs-server` (PR 7: `serve(app, { port?, hostname?, signals?, onListen? })` over @hono/node-server with
  graceful `close()`, and `alsLogging()` for `createKori({ logger, wrapRequest })`)
- `@korix/logger` (PR 8: `createLogger({ level?, reporter?, bindings?, errorSerializer? })` for `createKori({ logger })`,
  `jsonReporter()`, `prettyReporter()`, `silentReporter()`, `serializeError()`, and `toSink()` for `alsLogging({ sink })`)
- `@korix/cors` (PR 9: `cors({ origin?, methods?, allowHeaders?, exposeHeaders?, credentials?, maxAge? })`, a
  `wrapRequest` function that answers preflights and adds CORS headers)
- `@korix/eslint-plugin` (PR 10: the `no-discarded-value` rule for ESLint and Oxlint, which reports a dropped return
  value of `onStart`, `onRequest`, `onResponse`, `onError`, `prefix` or `applyPlugin`)

`@korix/example`, `@korix/script` and `@korix/eslint-config` were private before the rewrite and stay private.

Why nothing is published: `changeset publish` (run by `.github/workflows/release.yml`) only publishes packages whose
package.json is not private. With every package private, its publish plan is empty, and since
`privatePackages` defaults to `{ version: false, tag: false }` in @changesets/cli 3, `changeset version` bumps nothing,
keeps the pending changesets, and no git tag is made for a private package.

PR 12: remove `"private": true` and the description suffix from the nine packages above, and delete this file.
