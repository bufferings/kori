---
'@korix/kori': minor
'@korix/std-schema-adapter': minor
'@korix/openapi-plugin': minor
'@korix/std-schema-openapi-plugin': minor
'@korix/openapi-swagger-ui-plugin': minor
'@korix/nodejs-server': minor
'@korix/logger': minor
'@korix/cors': minor
'@korix/eslint-plugin': minor
---

The whole API was rewritten. App values are immutable: every method returns a new value, and `ready()` builds the
fetch handler. Packages: `@korix/kori`, `@korix/std-schema-adapter`, `@korix/openapi-plugin`, `@korix/std-schema-openapi-plugin`, `@korix/openapi-swagger-ui-plugin`, `@korix/nodejs-server`, `@korix/logger`, `@korix/cors`, `@korix/eslint-plugin`. See the guide at
https://bufferings.github.io/kori. There is no migration path from 0.4: start from the guide.
