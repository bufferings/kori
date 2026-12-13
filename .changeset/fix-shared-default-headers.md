---
'@korix/kori': patch
---

Fix truncated response bodies on Node.js: responses without custom headers no longer share one headers object, which `@hono/node-server` mutated with a `content-length` that then leaked into later responses.
