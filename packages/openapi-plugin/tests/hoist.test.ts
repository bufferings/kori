import { describe, test, expect } from 'vitest';

import { createDefsRegistry } from '../src/hoist.js';

// Ported from the old generator's hoist-schema-defs tests; a taken name now gets `_2`, `_3` (was Input/Output).
type Json = Record<string, unknown>;
const hoist = (registry: ReturnType<typeof createDefsRegistry>, schema: unknown) => registry.hoist(schema as Json);

describe('createDefsRegistry', () => {
  test('returns schemas without $defs unchanged and has no components', () => {
    const registry = createDefsRegistry();
    const schemaObject = { type: 'string' } as const;

    expect(hoist(registry, schemaObject)).toBe(schemaObject);
    expect(registry.components()).toEqual({});
  });

  test('moves $defs to components and rewrites refs', () => {
    const registry = createDefsRegistry();

    const result = hoist(registry, {
      type: 'array',
      items: { $ref: '#/$defs/Todo' },
      $defs: { Todo: { type: 'object', properties: { id: { type: 'string' } } } },
    });

    expect(result).toEqual({ type: 'array', items: { $ref: '#/components/schemas/Todo' } });
    expect(registry.components()).toEqual({ Todo: { type: 'object', properties: { id: { type: 'string' } } } });
  });

  test('reuses an identical definition registered earlier', () => {
    const registry = createDefsRegistry();
    const make = () => ({ $ref: '#/$defs/Todo', $defs: { Todo: { type: 'object' } } });

    hoist(registry, make());
    const second = hoist(registry, make());

    expect(second).toEqual({ $ref: '#/components/schemas/Todo' });
    expect(Object.keys(registry.components())).toEqual(['Todo']);
  });

  test('gives a different definition with the same name a suffixed name', () => {
    const registry = createDefsRegistry();

    hoist(registry, { $ref: '#/$defs/Todo', $defs: { Todo: { type: 'object', required: ['id', 'done'] } } });
    const input = hoist(registry, { $ref: '#/$defs/Todo', $defs: { Todo: { type: 'object', required: ['id'] } } });

    expect(input).toEqual({ $ref: '#/components/schemas/Todo_2' });
    expect(registry.components()).toEqual({
      Todo: { type: 'object', required: ['id', 'done'] },
      Todo_2: { type: 'object', required: ['id'] },
    });
  });

  test('treats a definition as different when a definition it refers to differs', () => {
    const registry = createDefsRegistry();
    const batch = (itemType: string) => ({
      $ref: '#/$defs/List',
      $defs: { List: { type: 'array', items: { $ref: '#/$defs/Item' } }, Item: { type: itemType } },
    });

    hoist(registry, batch('string'));
    const second = hoist(registry, batch('number'));

    expect(second).toEqual({ $ref: '#/components/schemas/List_2' });
    expect(registry.components()).toEqual({
      List: { type: 'array', items: { $ref: '#/components/schemas/Item' } },
      Item: { type: 'string' },
      List_2: { type: 'array', items: { $ref: '#/components/schemas/Item_2' } },
      Item_2: { type: 'number' },
    });
  });

  test('treats recursive definitions as different when any definition in the cycle differs', () => {
    const registry = createDefsRegistry();
    const make = (nameType: string) => ({
      $ref: '#/$defs/A',
      $defs: {
        A: { type: 'object', properties: { name: { type: nameType }, b: { $ref: '#/$defs/B' } } },
        B: { type: 'object', properties: { a: { $ref: '#/$defs/A' } } },
      },
    });

    hoist(registry, make('string'));
    const second = hoist(registry, make('number'));

    expect(second).toEqual({ $ref: '#/components/schemas/A_2' });
    const components = registry.components();
    expect(components.A_2).toEqual({
      type: 'object',
      properties: { name: { type: 'number' }, b: { $ref: '#/components/schemas/B_2' } },
    });
    expect(components.B_2).toEqual({
      type: 'object',
      properties: { a: { $ref: '#/components/schemas/A_2' } },
    });
    expect(components.B).toEqual({ type: 'object', properties: { a: { $ref: '#/components/schemas/A' } } });
  });

  test('reuses the earlier names of a definition and its dependencies across input and output', () => {
    const registry = createDefsRegistry();
    const make = (listTitle: string) => ({
      $ref: '#/$defs/List',
      $defs: {
        List: { type: 'array', title: listTitle, items: { $ref: '#/$defs/Item' } },
        Item: { type: 'string' },
      },
    });

    hoist(registry, make('first'));
    hoist(registry, make('second'));
    const third = hoist(registry, make('second'));

    expect(third).toEqual({ $ref: '#/components/schemas/List_2' });
    expect(Object.keys(registry.components()).sort()).toEqual(['Item', 'List', 'List_2']);
  });

  test('reserves names within one batch so different definitions never share one', () => {
    const registry = createDefsRegistry();
    hoist(registry, { $ref: '#/$defs/Todo', $defs: { Todo: { type: 'string' } } });

    const result = hoist(registry, {
      type: 'object',
      properties: { a: { $ref: '#/$defs/Todo' }, b: { $ref: '#/$defs/Todo_2' } },
      $defs: { Todo: { type: 'number' }, Todo_2: { type: 'boolean' } },
    });

    const props = result.properties as Record<string, { $ref: string }>;
    const refs = [props.a?.$ref ?? '', props.b?.$ref ?? ''];
    expect(new Set(refs).size).toBe(2);
    const components = registry.components();
    const name = (ref: string) => ref.replace('#/components/schemas/', '');
    expect(components[name(refs[0] ?? '')]).toEqual({ type: 'number' });
    expect(components[name(refs[1] ?? '')]).toEqual({ type: 'boolean' });
  });

  test('keeps the rest of the pointer when rewriting a ref', () => {
    const registry = createDefsRegistry();
    hoist(registry, { $ref: '#/$defs/Foo', $defs: { Foo: { type: 'string' } } });

    const result = hoist(registry, {
      $ref: '#/$defs/Foo/properties/id',
      $defs: { Foo: { type: 'object', properties: { id: { type: 'string' } } } },
    });

    expect(result).toEqual({ $ref: '#/components/schemas/Foo_2/properties/id' });
  });

  test('leaves refs inside literal values unchanged', () => {
    const registry = createDefsRegistry();

    const result = hoist(registry, {
      $ref: '#/$defs/Item',
      example: { $ref: '#/$defs/Item' },
      $defs: { Item: { type: 'object', default: { $ref: '#/$defs/Item' } } },
    });

    expect(result).toEqual({ $ref: '#/components/schemas/Item', example: { $ref: '#/$defs/Item' } });
    expect(registry.components()).toEqual({ Item: { type: 'object', default: { $ref: '#/$defs/Item' } } });
  });

  test('rewrites refs in properties named like literal keywords', () => {
    const registry = createDefsRegistry();

    const result = hoist(registry, {
      type: 'object',
      properties: {
        default: { $ref: '#/$defs/Item' },
        example: { $ref: '#/$defs/Item' },
        enum: { type: 'array', items: { $ref: '#/$defs/Item' } },
      },
      $defs: { Item: { type: 'string' } },
    });

    expect(result).toEqual({
      type: 'object',
      properties: {
        default: { $ref: '#/components/schemas/Item' },
        example: { $ref: '#/components/schemas/Item' },
        enum: { type: 'array', items: { $ref: '#/components/schemas/Item' } },
      },
    });
  });

  test('keeps keys named __proto__', () => {
    const registry = createDefsRegistry();
    const schemaObject = JSON.parse(
      '{"type":"object","properties":{"__proto__":{"$ref":"#/$defs/__proto__"}},"$defs":{"__proto__":{"type":"string"}}}',
    );

    const result = hoist(registry, schemaObject);

    expect(Object.keys(result.properties as object)).toEqual(['__proto__']);
    expect(Object.keys(registry.components())).toEqual(['__proto__']);
  });
});
