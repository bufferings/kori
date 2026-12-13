// JSON Schema `$defs` -> OpenAPI `components.schemas`. Converters such as zod's emit named schemas (`.meta({ id })`)
// as `$defs` with `$ref: "#/$defs/Name"`; inside an OpenAPI document that ref resolves against the document root,
// where no `$defs` exist. The registry moves each definition to `components.schemas` and rewrites the refs.
type Json = Record<string, unknown>;

const DEFS = '#/$defs/';
const COMPONENTS = '#/components/schemas/';
/** Keywords whose values are data, not schemas: refs inside them are left alone. */
const LITERAL = new Set(['const', 'default', 'enum', 'example', 'examples']);
/** Keywords whose value maps arbitrary names (such as property names) to schemas. */
const NAME_MAP = new Set(['properties', 'patternProperties', 'dependentSchemas', '$defs', 'definitions']);

const decode = (token: string) => token.replace(/~1/g, '/').replace(/~0/g, '~');
const encode = (name: string) => name.replace(/~/g, '~0').replace(/\//g, '~1');

/** Copies a schema, replacing each `$ref` into `#/$defs/` by `replace(name, restOfPointer)`. */
function mapRefs(value: unknown, replace: (name: string, rest: string) => unknown, isNameMap = false): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => mapRefs(item, replace));
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  const entries = Object.entries(value).map(([key, child]): [string, unknown] => {
    if (isNameMap) {
      return [key, mapRefs(child, replace)]; // keys are names here (a property may be called "default")
    }
    if (key === '$ref' && typeof child === 'string' && child.startsWith(DEFS)) {
      const [token = '', ...rest] = child.slice(DEFS.length).split('/');
      return [key, replace(decode(token), rest.map((r) => '/' + r).join(''))];
    }
    return [key, LITERAL.has(key) ? child : mapRefs(child, replace, NAME_MAP.has(key))];
  });
  return Object.fromEntries(entries); // own properties, so a key such as "__proto__" is kept
}

/**
 * One registry per document. A definition's identity covers it and every local definition it can reach, so
 * `List` of `Item: string` and `List` of `Item: number` differ (cycles included). The same name with the same
 * identity is merged; a different definition under a taken name gets `Name_2`, `Name_3`, ...
 */
export type DefsRegistry = {
  /** The schema without `$defs`, its refs pointing at `components.schemas`. */
  hoist(schema: Json): Json;
  /** The component a whole-component ref (`#/components/schemas/Name`) points to. */
  resolve(ref: unknown): Json | undefined;
  components(): Record<string, Json>;
};

export function createDefsRegistry(): DefsRegistry {
  const schemas = new Map<string, Json>(); // Maps keep any name (including "__proto__") as a plain key
  const identityOfName = new Map<string, string>();
  const nameOfIdentity = new Map<string, string>();

  const hoist = (schema: Json): Json => {
    const { $defs, ...rest } = schema;
    if (!$defs || typeof $defs !== 'object') {
      return schema;
    }
    const local = new Map(Object.entries($defs as Record<string, Json>));
    const direct = new Map(
      [...local].map(([name, def]) => {
        const refs = new Set<string>();
        mapRefs(def, (n) => void (local.has(n) && refs.add(n)));
        return [name, refs] as const;
      }),
    );
    const identity = (name: string) => {
      const seen = new Set([name]);
      for (const n of seen) {
        direct.get(n)?.forEach((m) => seen.add(m));
      }
      return JSON.stringify({ root: name, closure: [...seen].sort().map((n) => [n, local.get(n)]) });
    };

    const names = new Map<string, string>();
    for (const name of local.keys()) {
      const id = identity(name);
      let final = nameOfIdentity.get(id);
      for (let i = 1; final === undefined; i++) {
        const candidate = i === 1 ? name : `${name}_${i}`;
        if (!identityOfName.has(candidate)) {
          identityOfName.set(candidate, id);
          nameOfIdentity.set(id, candidate);
          final = candidate;
        }
      }
      names.set(name, final);
    }
    const rewrite = (v: unknown) =>
      mapRefs(v, (name, rest) => `${COMPONENTS}${encode(names.get(name) ?? name)}${rest}`) as Json;
    for (const [name, def] of local) {
      const final = names.get(name) ?? name;
      if (!schemas.has(final)) {
        schemas.set(final, rewrite(def));
      }
    }
    return rewrite(rest);
  };

  const resolve = (ref: unknown) =>
    typeof ref === 'string' && ref.startsWith(COMPONENTS)
      ? schemas.get(decode(ref.slice(COMPONENTS.length)))
      : undefined;
  return { hoist, resolve, components: () => Object.fromEntries(schemas) };
}
