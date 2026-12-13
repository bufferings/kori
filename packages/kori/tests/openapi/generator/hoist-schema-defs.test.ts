import { describe, test, expect } from 'vitest';

import { createSchemaDefsRegistry } from '../../../src/openapi/generator/hoist-schema-defs.js';
import { createLoggerStub } from '../test-helpers.js';

const log = createLoggerStub();

describe('createSchemaDefsRegistry', () => {
  test('returns schemas without $defs unchanged and has no components', () => {
    const registry = createSchemaDefsRegistry();
    const schemaObject = { type: 'string' } as const;

    expect(registry.hoist({ schemaObject, io: 'output', log })).toBe(schemaObject);
    expect(registry.components()).toBeUndefined();
  });

  test('moves $defs to components and rewrites refs', () => {
    const registry = createSchemaDefsRegistry();

    const result = registry.hoist({
      schemaObject: {
        type: 'array',
        items: { $ref: '#/$defs/Todo' },
        $defs: { Todo: { type: 'object', properties: { id: { type: 'string' } } } },
      } as any,
      io: 'output',
      log,
    });

    expect(result).toEqual({ type: 'array', items: { $ref: '#/components/schemas/Todo' } });
    expect(registry.components()).toEqual({ Todo: { type: 'object', properties: { id: { type: 'string' } } } });
  });

  test('reuses an identical definition registered earlier', () => {
    const registry = createSchemaDefsRegistry();
    const make = () => ({ $ref: '#/$defs/Todo', $defs: { Todo: { type: 'object' } } }) as any;

    registry.hoist({ schemaObject: make(), io: 'output', log });
    const second = registry.hoist({ schemaObject: make(), io: 'output', log });

    expect(second).toEqual({ $ref: '#/components/schemas/Todo' });
    expect(Object.keys(registry.components() ?? {})).toEqual(['Todo']);
  });

  test('gives a different definition with the same name a suffixed name', () => {
    const registry = createSchemaDefsRegistry();

    registry.hoist({
      schemaObject: { $ref: '#/$defs/Todo', $defs: { Todo: { type: 'object', required: ['id', 'done'] } } } as any,
      io: 'output',
      log,
    });
    const input = registry.hoist({
      schemaObject: { $ref: '#/$defs/Todo', $defs: { Todo: { type: 'object', required: ['id'] } } } as any,
      io: 'input',
      log,
    });

    expect(input).toEqual({ $ref: '#/components/schemas/TodoInput' });
    expect(registry.components()).toEqual({
      Todo: { type: 'object', required: ['id', 'done'] },
      TodoInput: { type: 'object', required: ['id'] },
    });
  });

  test('treats a definition as different when a definition it refers to differs', () => {
    const registry = createSchemaDefsRegistry();
    const batch = (itemType: string) =>
      ({
        $ref: '#/$defs/List',
        $defs: { List: { type: 'array', items: { $ref: '#/$defs/Item' } }, Item: { type: itemType } },
      }) as any;

    registry.hoist({ schemaObject: batch('string'), io: 'output', log });
    const second = registry.hoist({ schemaObject: batch('number'), io: 'output', log });

    expect(second).toEqual({ $ref: '#/components/schemas/ListOutput' });
    expect(registry.components()).toEqual({
      List: { type: 'array', items: { $ref: '#/components/schemas/Item' } },
      Item: { type: 'string' },
      ListOutput: { type: 'array', items: { $ref: '#/components/schemas/ItemOutput' } },
      ItemOutput: { type: 'number' },
    });
  });

  test('treats recursive definitions as different when any definition in the cycle differs', () => {
    const registry = createSchemaDefsRegistry();
    const make = (nameType: string) =>
      ({
        $ref: '#/$defs/A',
        $defs: {
          A: { type: 'object', properties: { name: { type: nameType }, b: { $ref: '#/$defs/B' } } },
          B: { type: 'object', properties: { a: { $ref: '#/$defs/A' } } },
        },
      }) as any;

    registry.hoist({ schemaObject: make('string'), io: 'input', log });
    const second = registry.hoist({ schemaObject: make('number'), io: 'output', log });

    expect(second).toEqual({ $ref: '#/components/schemas/AOutput' });
    const components = registry.components() ?? {};
    expect(components.AOutput).toEqual({
      type: 'object',
      properties: { name: { type: 'number' }, b: { $ref: '#/components/schemas/BOutput' } },
    });
    expect(components.BOutput).toEqual({
      type: 'object',
      properties: { a: { $ref: '#/components/schemas/AOutput' } },
    });
    expect(components.B).toEqual({ type: 'object', properties: { a: { $ref: '#/components/schemas/A' } } });
  });

  test('reuses the earlier names of a definition and its dependencies across input and output', () => {
    const registry = createSchemaDefsRegistry();
    const make = (listTitle: string) =>
      ({
        $ref: '#/$defs/List',
        $defs: {
          List: { type: 'array', title: listTitle, items: { $ref: '#/$defs/Item' } },
          Item: { type: 'string' },
        },
      }) as any;

    registry.hoist({ schemaObject: make('first'), io: 'output', log });
    registry.hoist({ schemaObject: make('second'), io: 'input', log });
    const third = registry.hoist({ schemaObject: make('second'), io: 'output', log });

    expect(third).toEqual({ $ref: '#/components/schemas/ListInput' });
    expect(Object.keys(registry.components() ?? {}).sort()).toEqual(['Item', 'List', 'ListInput']);
  });

  test('reserves names within one batch so different definitions never share one', () => {
    const registry = createSchemaDefsRegistry();
    registry.hoist({
      schemaObject: { $ref: '#/$defs/Todo', $defs: { Todo: { type: 'string' } } } as any,
      io: 'output',
      log,
    });

    const result = registry.hoist({
      schemaObject: {
        type: 'object',
        properties: { a: { $ref: '#/$defs/Todo' }, b: { $ref: '#/$defs/TodoInput' } },
        $defs: { Todo: { type: 'number' }, TodoInput: { type: 'boolean' } },
      } as any,
      io: 'input',
      log,
    });

    const refs = [(result as any).properties.a.$ref, (result as any).properties.b.$ref];
    expect(new Set(refs).size).toBe(2);
    const components = registry.components() ?? {};
    const name = (ref: string) => ref.replace('#/components/schemas/', '');
    expect(components[name(refs[0])]).toEqual({ type: 'number' });
    expect(components[name(refs[1])]).toEqual({ type: 'boolean' });
  });

  test('keeps the rest of the pointer when rewriting a ref', () => {
    const registry = createSchemaDefsRegistry();
    registry.hoist({
      schemaObject: { $ref: '#/$defs/Foo', $defs: { Foo: { type: 'string' } } } as any,
      io: 'output',
      log,
    });

    const result = registry.hoist({
      schemaObject: {
        $ref: '#/$defs/Foo/properties/id',
        $defs: { Foo: { type: 'object', properties: { id: { type: 'string' } } } },
      } as any,
      io: 'input',
      log,
    });

    expect(result).toEqual({ $ref: '#/components/schemas/FooInput/properties/id' });
  });

  test('leaves refs inside literal values unchanged', () => {
    const registry = createSchemaDefsRegistry();

    const result = registry.hoist({
      schemaObject: {
        $ref: '#/$defs/Item',
        example: { $ref: '#/$defs/Item' },
        $defs: { Item: { type: 'object', default: { $ref: '#/$defs/Item' } } },
      } as any,
      io: 'output',
      log,
    });

    expect(result).toEqual({ $ref: '#/components/schemas/Item', example: { $ref: '#/$defs/Item' } });
    expect(registry.components()).toEqual({ Item: { type: 'object', default: { $ref: '#/$defs/Item' } } });
  });

  test('rewrites refs in properties named like literal keywords', () => {
    const registry = createSchemaDefsRegistry();

    const result = registry.hoist({
      schemaObject: {
        type: 'object',
        properties: {
          default: { $ref: '#/$defs/Item' },
          example: { $ref: '#/$defs/Item' },
          enum: { type: 'array', items: { $ref: '#/$defs/Item' } },
        },
        $defs: { Item: { type: 'string' } },
      } as any,
      io: 'output',
      log,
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
    const registry = createSchemaDefsRegistry();
    const schemaObject = JSON.parse(
      '{"type":"object","properties":{"__proto__":{"$ref":"#/$defs/__proto__"}},"$defs":{"__proto__":{"type":"string"}}}',
    );

    const result = registry.hoist({ schemaObject, io: 'output', log }) as any;

    expect(Object.keys(result.properties)).toEqual(['__proto__']);
    expect(Object.keys(registry.components() ?? {})).toEqual(['__proto__']);
  });
});
