---
'@korix/kori': minor
'@korix/nodejs-server': minor
---

Kori now runs on Hono 5's router (`hono` 5.0.0) and `@hono/node-server` 2.

- A `*` inside a path segment, such as `/x*y`, is now a literal character, not a wildcard. A trailing `*` still matches zero or more segments.
- An optional parameter after a wildcard, such as `/files/*/:name?`, is not supported. `ready()` now rejects, naming the route, when the router cannot take a route path, before any `onStart` runs. Before, every request failed.
- Node.js 22.12 or later is required.
