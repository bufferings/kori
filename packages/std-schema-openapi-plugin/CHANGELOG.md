# @korix/std-schema-openapi-plugin

## 0.5.0

### Minor Changes

- [#209](https://github.com/bufferings/kori/pull/209) [`7d6ecda`](https://github.com/bufferings/kori/commit/7d6ecda6cf9a03a92db6b6636872bf8fca889eff) Thanks [@bufferings](https://github.com/bufferings)! - Generate accurate request schemas and valid references in OpenAPI documents.

  - Request parameters and bodies are now described from the schema's input side, and responses from its output side. Fields with `.default()` are no longer listed as required in request bodies, and request schemas with `.transform()` are documented instead of being dropped with a warning.
  - `ConvertSchemaFn` takes an optional `io` (`'input' | 'output'`, exported as `SchemaIo`). Custom converters that ignore it keep their current behavior.
  - JSON Schema `$defs` (for example from Zod's `.meta({ id })`) are moved to `components.schemas` and their `$ref`s rewritten. Before, the refs pointed at `#/$defs/...`, which does not resolve in an OpenAPI document.

- [#201](https://github.com/bufferings/kori/pull/201) [`151a44a`](https://github.com/bufferings/kori/commit/151a44a522d0d636317a94922532901f08315d07) Thanks [@bufferings](https://github.com/bufferings)! - Require Node.js 22 or later (`engines.node: >=22.0.0`). Node.js 20 reached end-of-life on 2026-04-30. Kori now supports the Node.js release lines that are under upstream support, and CI tests on Node.js 22, 24 and 26.

  `@korix/openapi-swagger-ui-plugin` also bundles Swagger UI 5.36.0 (was 5.31.0).

### Patch Changes

- Updated dependencies [[`7d6ecda`](https://github.com/bufferings/kori/commit/7d6ecda6cf9a03a92db6b6636872bf8fca889eff), [`5a807d7`](https://github.com/bufferings/kori/commit/5a807d70ca99c6c50a3b459934075511c643a010), [`151a44a`](https://github.com/bufferings/kori/commit/151a44a522d0d636317a94922532901f08315d07), [`b99a302`](https://github.com/bufferings/kori/commit/b99a302e950ebed2bab2b1f1bf4bd7319b61e3cc), [`3757328`](https://github.com/bufferings/kori/commit/3757328948ced6c95878ae6f6cf3769158591daa)]:
  - @korix/openapi-plugin@0.5.0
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
  - @korix/openapi-plugin@0.4.0
