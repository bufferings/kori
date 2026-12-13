---
'@korix/kori': minor
'@korix/openapi-swagger-ui-plugin': patch
---

Ship Standard Schema validation and OpenAPI generation with the core package.

- **Breaking:** `@korix/std-schema-adapter`, `@korix/openapi-plugin` and `@korix/std-schema-openapi-plugin` are discontinued. Their code now lives in `@korix/kori`, and every symbol they exported is exported from `@korix/kori` under the same name (for example `stdRequestSchema`, `stdResponseSchema`, `enableStdRequestValidation`, `openApiPlugin`, `stdSchemaOpenApiPlugin`, `openApiMeta`). To migrate, uninstall those packages and change their imports to `@korix/kori`. Behavior is unchanged. The three packages will be marked deprecated on npm with a pointer to `@korix/kori`.
- `@korix/kori` now depends on `@standard-schema/spec` and `openapi3-ts`, which are used for types only. You no longer need to install them yourself.
- `@korix/openapi-swagger-ui-plugin` now depends only on `@korix/kori` (it used to also need `@korix/openapi-plugin`).
