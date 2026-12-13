import { type SchemaObject } from 'openapi3-ts/oas31';

import { type KoriLogger } from '../../logging/index.js';
import { type SchemaIo } from '../schema-converter/index.js';

const DEFS_REF_PREFIX = '#/$defs/';
const COMPONENTS_REF_PREFIX = '#/components/schemas/';

/** Keywords whose values are data, not schemas: refs inside them are left alone. */
const LITERAL_KEYWORDS = new Set(['const', 'default', 'enum', 'example', 'examples']);

/** Keywords whose value maps arbitrary names (such as property names) to schemas. */
const NAME_MAP_KEYWORDS = new Set(['properties', 'patternProperties', 'dependentSchemas', '$defs', 'definitions']);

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
 * `NameOutput`, then a number. Two definitions count as the same only when the
 * definitions they refer to are the same too.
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
  // Maps keep arbitrary names (including "__proto__") as plain keys.
  const schemas = new Map<string, SchemaObject>();
  const identities = new Map<string, string>();
  const nameByIdentity = new Map<string, string>();

  const hoist: SchemaDefsRegistry['hoist'] = ({ schemaObject, io, log }) => {
    const { $defs: defs, ...rest } = schemaObject as SchemaObject & { $defs?: Record<string, SchemaObject> };
    if (!defs || typeof defs !== 'object') {
      return schemaObject;
    }

    const localDefs = new Map(Object.entries(defs));
    const identityOf = createIdentityResolver(localDefs);

    // Choose a component name for each definition. Names picked in this batch
    // are reserved at once, so two different definitions never share one.
    const finalNames = new Map<string, string>();
    for (const name of localDefs.keys()) {
      const identity = identityOf(name);
      const known = nameByIdentity.get(identity);
      if (known !== undefined) {
        // Same definition and dependencies as before: reuse its component, so
        // the names of its dependencies stay consistent with it.
        finalNames.set(name, known);
        continue;
      }
      const suffixed = `${name}${io === 'input' ? 'Input' : 'Output'}`;
      for (let i = 0; ; i++) {
        const candidate = i === 0 ? name : i === 1 ? suffixed : `${suffixed}${i}`;
        const existing = identities.get(candidate);
        if (existing === undefined) {
          identities.set(candidate, identity);
          nameByIdentity.set(identity, candidate);
          finalNames.set(name, candidate);
          if (candidate !== name) {
            log.debug('Renamed schema definition to avoid a conflict', { name, finalName: candidate });
          }
          break;
        }
      }
    }

    for (const [name, definition] of localDefs) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const finalName = finalNames.get(name)!;
      if (!schemas.has(finalName)) {
        schemas.set(finalName, rewriteRefs(definition, finalNames) as SchemaObject);
      }
    }

    return rewriteRefs(rest, finalNames) as SchemaObject;
  };

  return {
    hoist,
    components: () => (schemas.size > 0 ? Object.fromEntries(schemas) : undefined),
  };
}

/**
 * Returns a function giving each local definition an identity string that
 * covers the definition and every definition it can reach, so that `List` of
 * `Item: string` and `List` of `Item: number` differ, recursive ones included.
 */
function createIdentityResolver(localDefs: Map<string, SchemaObject>): (name: string) => string {
  const directRefs = new Map<string, Set<string>>();
  for (const [name, definition] of localDefs) {
    const refs = new Set<string>();
    replaceLocalRefs(definition, (refName) => {
      if (localDefs.has(refName)) {
        refs.add(refName);
      }
      return undefined;
    });
    directRefs.set(name, refs);
  }

  return (name) => {
    const reachable = new Set<string>([name]);
    const queue = [name];
    for (let current = queue.pop(); current !== undefined; current = queue.pop()) {
      for (const next of directRefs.get(current) ?? []) {
        if (!reachable.has(next)) {
          reachable.add(next);
          queue.push(next);
        }
      }
    }
    const closure = [...reachable].sort().map((n) => [n, localDefs.get(n)]);
    return JSON.stringify({ root: name, closure });
  };
}

/**
 * Splits a `#/$defs/...` ref into the definition name (decoded) and the rest of
 * the JSON Pointer, e.g. `#/$defs/Foo/properties/id` gives `Foo` and `/properties/id`.
 */
function parseDefsRef(ref: string): { name: string; rest: string } | undefined {
  if (!ref.startsWith(DEFS_REF_PREFIX)) {
    return undefined;
  }
  const pointer = ref.slice(DEFS_REF_PREFIX.length);
  const slash = pointer.indexOf('/');
  const token = slash === -1 ? pointer : pointer.slice(0, slash);
  const rest = slash === -1 ? '' : pointer.slice(slash);
  return { name: decodePointerToken(token), rest };
}

function decodePointerToken(token: string): string {
  return token.replace(/~1/g, '/').replace(/~0/g, '~');
}

function encodePointerToken(name: string): string {
  return name.replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * Copies a schema value, replacing the value of each `$ref` that points into
 * `#/$defs/` with the replacer's result. Values under literal keywords are
 * copied unchanged.
 */
function replaceLocalRefs(
  value: unknown,
  replacer: (name: string, rest: string) => unknown,
  isNameMap = false,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => replaceLocalRefs(item, replacer));
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }

  const entries: [string, unknown][] = [];
  for (const [key, child] of Object.entries(value)) {
    if (isNameMap) {
      // Keys here are names (a property may be called "default"); values are schemas.
      entries.push([key, replaceLocalRefs(child, replacer)]);
      continue;
    }
    const parsed = key === '$ref' && typeof child === 'string' ? parseDefsRef(child) : undefined;
    if (parsed) {
      entries.push([key, replacer(parsed.name, parsed.rest)]);
    } else if (LITERAL_KEYWORDS.has(key)) {
      entries.push([key, child]);
    } else {
      entries.push([key, replaceLocalRefs(child, replacer, NAME_MAP_KEYWORDS.has(key))]);
    }
  }
  // fromEntries defines own properties, so a key such as "__proto__" is kept.
  return Object.fromEntries(entries);
}

function rewriteRefs(value: unknown, names: Map<string, string>): unknown {
  return replaceLocalRefs(value, (name, rest) => {
    const finalName = names.get(name) ?? name;
    return `${COMPONENTS_REF_PREFIX}${encodePointerToken(finalName)}${rest}`;
  });
}
