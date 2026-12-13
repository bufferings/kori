/** True for Errors from any realm: `Error.isError` when available, else `instanceof Error` or an Error-shaped object. */
export function isError(value: unknown): value is Error {
  const native = (Error as { isError?: (v: unknown) => boolean }).isError;
  if (native?.(value) || value instanceof Error) {
    return true;
  }
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { name, message } = value as { name?: unknown; message?: unknown };
  return typeof name === 'string' && typeof message === 'string' && 'stack' in value;
}

const isContainer = (v: unknown): v is object => {
  if (Array.isArray(v)) {
    return true;
  }
  const proto: unknown = typeof v === 'object' && v !== null ? Object.getPrototypeOf(v) : undefined;
  return proto === Object.prototype || proto === null;
};

/**
 * Replaces every Error at any depth of `value`'s arrays and plain objects with `ser(error)`, copying only what changes.
 * Other objects are kept as they are; a cycle becomes `'[Circular]'`. A throwing getter throws.
 */
export function mapErrors(value: unknown, ser: (e: unknown) => unknown, path: object[] = []): unknown {
  if (isError(value)) {
    return ser(value);
  }
  if (!isContainer(value)) {
    return value;
  }
  if (path.includes(value)) {
    return '[Circular]';
  }
  path.push(value);
  try {
    const source = value as Record<string, unknown>;
    const out = (Array.isArray(value) ? [] : {}) as Record<string, unknown>;
    let changed = false;
    for (const key of Object.keys(value)) {
      out[key] = mapErrors(source[key], ser, path);
      changed ||= out[key] !== source[key];
    }
    return changed ? out : value;
  } finally {
    path.pop();
  }
}

/**
 * Turns an Error into `{ name, message, stack, cause, errors, ...own enumerable props }` for logging, serializing
 * Errors found at any depth of those values the same way (an Error met twice becomes `'[Circular]'`). A property whose
 * getter throws is left out. Any other value is returned with the Errors inside it serialized.
 */
export function serializeError(error: unknown): unknown {
  const seen = new Set<object>();
  const ser = (e: unknown): unknown => {
    const err = e as Error & Record<string, unknown>;
    if (seen.has(err)) {
      return '[Circular]';
    }
    seen.add(err);
    const out: Record<string, unknown> = {};
    let keys = ['name', 'message', 'stack', 'cause', 'errors'];
    try {
      keys = [...new Set([...keys, ...Object.keys(err)])];
    } catch {
      // keep the standard keys
    }
    for (const key of keys) {
      try {
        const v = err[key];
        if (v !== undefined) {
          out[key] = mapErrors(v, ser);
        }
      } catch {
        // drop only this property
      }
    }
    return out;
  };
  try {
    return mapErrors(error, ser);
  } catch {
    return '[Unserializable]';
  }
}
