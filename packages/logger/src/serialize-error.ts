/**
 * Turns an Error into `{ name, message, stack, cause, ...own enumerable props }` for logging. `cause` is serialized the
 * same way (an Error met twice becomes `'[Circular]'`). Any other value is returned unchanged.
 */
export function serializeError(error: unknown): unknown {
  try {
    return serialize(error, new Set());
  } catch {
    return error instanceof Error ? { name: error.name, message: error.message } : String(error);
  }
}

function serialize(value: unknown, seen: Set<Error>): unknown {
  if (!(value instanceof Error)) {
    return value;
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);
  const out: Record<string, unknown> = { name: value.name, message: value.message, stack: value.stack };
  if (value.cause !== undefined) {
    out.cause = serialize(value.cause, seen);
  }
  for (const [key, v] of Object.entries(value)) {
    if (key !== 'cause') {
      out[key] = serialize(v, seen);
    }
  }
  return out;
}
