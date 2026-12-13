import { type KoriValidationIssue, type KoriValidationResult, type KoriValidator } from '@korix/kori';

/** A Standard Schema v1 issue: a path segment is a key, or an object holding one. */
export type StdSchemaIssue = {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
};

const toKey = (segment: PropertyKey | { readonly key: PropertyKey }): string | number => {
  const key = typeof segment === 'object' ? segment.key : segment;
  return typeof key === 'symbol' ? key.toString() : key;
};

const toIssue = ({ message, path }: StdSchemaIssue): KoriValidationIssue =>
  path ? { message, path: path.map(toKey) } : { message };

type StdResult = { readonly value?: unknown; readonly issues?: readonly StdSchemaIssue[] | undefined };
const toResult = (r: StdResult): KoriValidationResult =>
  r.issues ? { ok: false, issues: r.issues.map(toIssue) } : { ok: true, value: r.value };

/**
 * A Kori validator for any Standard Schema v1 library (zod, valibot, arktype, ...):
 * `createKori({ validator: stdSchemaValidator() })`.
 * Runs `schema['~standard'].validate` (sync or async) and maps its issues to `{ message, path }`.
 */
export function stdSchemaValidator(): KoriValidator {
  return {
    validate(schema, value) {
      try {
        const r: StdResult | Promise<StdResult> = schema['~standard'].validate(value);
        // Any thenable (including a Promise from another realm) is awaited; a plain result is wrapped.
        return typeof (r as { then?: unknown }).then === 'function'
          ? Promise.resolve(r).then(toResult)
          : Promise.resolve(toResult(r as StdResult));
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)));
      }
    },
  };
}
