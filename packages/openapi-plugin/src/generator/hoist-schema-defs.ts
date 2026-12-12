import { type KoriLogger } from '@korix/kori';
import { type SchemaObject } from 'openapi3-ts/oas31';

import { type SchemaIo } from '../schema-converter/index.js';

const DEFS_REF_PREFIX = '#/$defs/';
const COMPONENTS_REF_PREFIX = '#/components/schemas/';

/**
 * Collects JSON Schema `$defs` into OpenAPI `components.schemas`.
 *
 * Converters such as Zod's emit named schemas (`.meta({ id })`) as `$defs` with
 * `$ref: "#/$defs/Name"`. Inside an OpenAPI document that reference resolves
 * against the document root, where no `$defs` exist, so it is broken. The
 * registry moves each definition to `components.schemas` and rewrites the refs.
 *
 * When the same name is used with a different definition (for example the input
 * and output side of one schema), the later one gets a suffix: `NameInput` or
 * `NameOutput`, then a number.
 *
 * @internal
 */
export type SchemaDefsRegistry = {
  hoist: (options: { schemaObject: SchemaObject; io: SchemaIo | undefined; log: KoriLogger }) => SchemaObject;
  components: () => Record<string, SchemaObject> | undefined;
};

/**
 * Creates a registry for one document generation.
 *
 * @internal
 */
export function createSchemaDefsRegistry(): SchemaDefsRegistry {
  const schemas: Record<string, SchemaObject> = {};
  const serialized = new Map<string, string>();

  const pickName = ({ name, json, io }: { name: string; json: string; io: SchemaIo | undefined }): string => {
    const suffixed = `${name}${io === 'input' ? 'Input' : 'Output'}`;
    for (let i = 0; ; i++) {
      const candidate = i === 0 ? name : i === 1 ? suffixed : `${suffixed}${i}`;
      const existing = serialized.get(candidate);
      if (existing === undefined || existing === json) {
        return candidate;
      }
    }
  };

  const hoist: SchemaDefsRegistry['hoist'] = ({ schemaObject, io, log }) => {
    const { $defs: defs, ...rest } = schemaObject as SchemaObject & { $defs?: Record<string, SchemaObject> };
    if (!defs || typeof defs !== 'object') {
      return schemaObject;
    }

    // Pass 1: choose a component name for each definition, comparing them as
    // the converter wrote them.
    const finalNames = new Map<string, string>();
    for (const [name, definition] of Object.entries(defs)) {
      finalNames.set(name, pickName({ name, json: JSON.stringify(definition), io }));
    }

    // Pass 2: store the definitions with refs pointing at the chosen names.
    for (const [name, definition] of Object.entries(defs)) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const finalName = finalNames.get(name)!;
      if (!serialized.has(finalName)) {
        serialized.set(finalName, JSON.stringify(definition));
        schemas[finalName] = rewriteRefs(definition, finalNames) as SchemaObject;
      }
      if (finalName !== name) {
        log.debug('Renamed schema definition to avoid a conflict', { name, finalName });
      }
    }

    return rewriteRefs(rest, finalNames) as SchemaObject;
  };

  return {
    hoist,
    components: () => (Object.keys(schemas).length > 0 ? schemas : undefined),
  };
}

function rewriteRefs(value: unknown, names: Map<string, string>): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => rewriteRefs(item, names));
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }

  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === '$ref' && typeof child === 'string' && child.startsWith(DEFS_REF_PREFIX)) {
      const name = child.slice(DEFS_REF_PREFIX.length);
      result[key] = `${COMPONENTS_REF_PREFIX}${names.get(name) ?? name}`;
    } else {
      result[key] = rewriteRefs(child, names);
    }
  }
  return result;
}
