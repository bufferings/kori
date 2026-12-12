import { describe, test, expect } from 'vitest';

import { createSchemaDefsRegistry } from '../../src/generator/hoist-schema-defs.js';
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

  test('rewrites refs between definitions, including renamed ones', () => {
    const registry = createSchemaDefsRegistry();

    registry.hoist({
      schemaObject: { $ref: '#/$defs/Item', $defs: { Item: { type: 'string' } } } as any,
      io: 'output',
      log,
    });
    const result = registry.hoist({
      schemaObject: {
        $ref: '#/$defs/List',
        $defs: {
          List: { type: 'array', items: { $ref: '#/$defs/Item' } },
          Item: { type: 'number' },
        },
      } as any,
      io: 'output',
      log,
    });

    expect(result).toEqual({ $ref: '#/components/schemas/List' });
    expect(registry.components()).toEqual({
      Item: { type: 'string' },
      List: { type: 'array', items: { $ref: '#/components/schemas/ItemOutput' } },
      ItemOutput: { type: 'number' },
    });
  });
});
