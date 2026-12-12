---
'@korix/openapi-plugin': minor
'@korix/std-schema-openapi-plugin': minor
---

Generate accurate request schemas and valid references in OpenAPI documents.

- Request parameters and bodies are now described from the schema's input side, and responses from its output side. Fields with `.default()` are no longer listed as required in request bodies, and request schemas with `.transform()` are documented instead of being dropped with a warning.
- `ConvertSchemaFn` takes an optional `io` (`'input' | 'output'`, exported as `SchemaIo`). Custom converters that ignore it keep their current behavior.
- JSON Schema `$defs` (for example from Zod's `.meta({ id })`) are moved to `components.schemas` and their `$ref`s rewritten. Before, the refs pointed at `#/$defs/...`, which does not resolve in an OpenAPI document.
