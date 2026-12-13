import { type SchemaObject } from 'openapi3-ts/oas31';

import { type KoriSchemaBase } from '../../schema/index.js';

/**
 * Which side of a schema to describe.
 *
 * `input` is what the schema accepts (used for requests), `output` is what it
 * produces (used for responses). They differ for defaults and transforms: a
 * field with a default is optional on input but always present on output.
 */
export type SchemaIo = 'input' | 'output';

/**
 * Function type for converting Kori schemas to OpenAPI schema objects.
 *
 * @param schema - Kori schema to convert
 * @param io - Side of the schema to describe; converters treat a missing value as `output`
 * @returns OpenAPI SchemaObject, or undefined if conversion fails
 */
export type ConvertSchemaFn = ({ schema, io }: { schema: KoriSchemaBase; io?: SchemaIo }) => SchemaObject | undefined;

/**
 * Schema converter interface for extending OpenAPI document generation.
 *
 * Converters allow the OpenAPI plugin to handle different schema types
 * (e.g., Zod, JSON Schema, custom validators) by providing conversion
 * logic to OpenAPI schema format.
 *
 * @example
 * ```typescript
 * const myConverter: SchemaConverter = {
 *   name: 'my-schema-converter',
 *   canConvert: ({ schema }) => {
 *     return schema.provider === 'my-provider';
 *   },
 *   convert: ({ schema }) => {
 *     return { type: 'string' };
 *   }
 * };
 * ```
 */
export type SchemaConverter = {
  /** Unique name identifying this converter */
  name: string;
  /** Determines if this converter can handle the given schema */
  canConvert: ({ schema }: { schema: KoriSchemaBase }) => boolean;
  /** Converts the schema to OpenAPI format */
  convert: ConvertSchemaFn;
};
