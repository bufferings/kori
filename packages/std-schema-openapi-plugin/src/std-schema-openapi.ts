import { type KoriPlugin, type StandardSchema } from '@korix/kori';
import { openApi, type OpenApiOptions, type SchemaConverter } from '@korix/openapi-plugin';

/** The optional Standard JSON Schema surface of a Standard Schema (zod 4, arktype, ...). */
type JsonSchemaCapable = {
  readonly '~standard': {
    readonly jsonSchema?: Readonly<Record<'input' | 'output', (options: { target: string }) => object>>;
  };
};

/**
 * A SchemaConverter using Standard JSON Schema: `schema['~standard'].jsonSchema[io]({ target: 'draft-2020-12' })`.
 * A schema whose library has no Standard JSON Schema support, or whose conversion throws, gives `undefined`.
 */
export function stdSchemaConverter(): SchemaConverter {
  return {
    toJsonSchema(schema: StandardSchema, io: 'input' | 'output') {
      try {
        return (schema as unknown as JsonSchemaCapable)['~standard'].jsonSchema?.[io]({ target: 'draft-2020-12' });
      } catch {
        return undefined;
      }
    },
  };
}

/** `openApi(options)` with `converter: stdSchemaConverter()`. */
// eslint-disable-next-line typescript/no-empty-object-type -- needs nothing, adds nothing visible
export function stdSchemaOpenApi(options: Omit<OpenApiOptions, 'converter'>): KoriPlugin<{}, {}, {}, {}> {
  return openApi({ ...options, converter: stdSchemaConverter() });
}
