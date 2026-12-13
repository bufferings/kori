# Kori examples

Usage examples for Kori. Each example module only builds its app (`export const app`); `src/serve.ts` serves one on
Node.js, and `tests/examples.test.ts` runs each through `(await app.ready()).fetch` without a server.

| Example         | Files                                                           | Run                        | URL                                |
| --------------- | --------------------------------------------------------------- | -------------------------- | ---------------------------------- |
| Getting started | `src/getting-started.ts`                                        | `pnpm dev:getting-started` | http://localhost:3000/docs         |
| Advanced usage  | `src/advanced-usage.ts`                                         | `pnpm dev:advanced-usage`  | http://localhost:3001/health       |
| Routes module   | `src/routes-module/` (`app.ts`, `users.ts`, `me.ts`, `main.ts`) | `pnpm dev:routes-module`   | http://localhost:3002/api/users/u1 |

- **Getting started**: routes with and without schemas, request validation, typed responses, an OpenAPI document and
  Swagger UI.
- **Advanced usage**: `onStart` with `withEnv`, a plugin, a guard declared with `withResponses`, `ctx.can.fail`,
  `requireOneOf`, `onError`, the `errors` option, `notFound`, CORS and request-scoped logging.
- **Routes module**: routes in their own files, typed with `typeof` of the value they attach to.

See the [guide](https://bufferings.github.io/kori) for the concepts.

## License

MIT
