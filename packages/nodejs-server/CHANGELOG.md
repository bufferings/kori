# @korix/nodejs-server

## 0.5.0

### Minor Changes

- [#201](https://github.com/bufferings/kori/pull/201) [`151a44a`](https://github.com/bufferings/kori/commit/151a44a522d0d636317a94922532901f08315d07) Thanks [@bufferings](https://github.com/bufferings)! - Require Node.js 22 or later (`engines.node: >=22.0.0`). Node.js 20 reached end-of-life on 2026-04-30. Kori now supports the Node.js release lines that are under upstream support, and CI tests on Node.js 22, 24 and 26.

  `@korix/openapi-swagger-ui-plugin` also bundles Swagger UI 5.36.0 (was 5.31.0).

### Patch Changes

- [#200](https://github.com/bufferings/kori/pull/200) [`b99a302`](https://github.com/bufferings/kori/commit/b99a302e950ebed2bab2b1f1bf4bd7319b61e3cc) Thanks [@bufferings](https://github.com/bufferings)! - Update runtime dependencies to versions with security fixes: `hono` 4.11.3 → 4.13.23 and `@hono/node-server` 1.19.7 → 1.19.19.

  With the newer Hono router, an optional parameter pattern without a leading slash (e.g. `:version?`) now extracts the parameter at runtime, matching its inferred type.

- Updated dependencies [[`151a44a`](https://github.com/bufferings/kori/commit/151a44a522d0d636317a94922532901f08315d07), [`b99a302`](https://github.com/bufferings/kori/commit/b99a302e950ebed2bab2b1f1bf4bd7319b61e3cc), [`3757328`](https://github.com/bufferings/kori/commit/3757328948ced6c95878ae6f6cf3769158591daa)]:
  - @korix/kori@0.5.0

## 0.4.0

### Minor Changes

- [#165](https://github.com/bufferings/kori/pull/165) [`b52c49d`](https://github.com/bufferings/kori/commit/b52c49d4ab75b4d38ee33ca4b0e2e955d3772309) Thanks [@bufferings](https://github.com/bufferings)! - Complete core framework features
  - Routing, handler context, and plugin system
  - OpenAPI document generation and Swagger UI
  - Standard Schema validation support

### Patch Changes

- Updated dependencies [[`b52c49d`](https://github.com/bufferings/kori/commit/b52c49d4ab75b4d38ee33ca4b0e2e955d3772309)]:
  - @korix/kori@0.4.0
