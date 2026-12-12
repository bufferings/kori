---
'@korix/kori': patch
'@korix/nodejs-server': patch
---

Update runtime dependencies to versions with security fixes: `hono` 4.11.3 → 4.13.23 and `@hono/node-server` 1.19.7 → 1.19.19.

With the newer Hono router, an optional parameter pattern without a leading slash (e.g. `:version?`) now extracts the parameter at runtime, matching its inferred type.
