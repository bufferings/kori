import {
  type ResponsesObject,
  type SchemaObject,
  type MediaTypeObject,
  type HeadersObject,
  type HeaderObject,
} from 'openapi3-ts/oas31';

import { type KoriLogger } from '../../logging/index.js';
import { type KoriResponseSchemaBase } from '../../response-schema/index.js';
import { isKoriSchema, type KoriSchemaBase } from '../../schema/index.js';
import { type ConvertSchemaFn } from '../schema-converter/index.js';

/**
 * Creates a MediaTypeObject from a SchemaObject, copying metadata to the MediaType level.
 *
 * Copies example and examples from the SchemaObject to the MediaType level,
 * following OpenAPI specification recommendations.
 *
 * @param schemaObject - OpenAPI schema object to convert
 * @returns OpenAPI MediaTypeObject with schema and optional examples
 */
function createMediaTypeObject({ schemaObject }: { schemaObject: SchemaObject }): MediaTypeObject {
  const mediaType: MediaTypeObject = {
    schema: schemaObject,
  };

  if (schemaObject.example !== undefined) {
    mediaType.example = schemaObject.example as unknown;
  }
  if (schemaObject.examples !== undefined) {
    mediaType.examples = schemaObject.examples as unknown as MediaTypeObject['examples'];
  }

  return mediaType;
}

/**
 * Generates HeadersObject from a response headers schema.
 *
 * Extracts individual header definitions from the schema properties and converts them
 * to OpenAPI HeaderObject format with metadata at the header level.
 *
 * @param headersSchema - Kori schema for response headers
 * @param convertSchema - Function to convert Kori schema to OpenAPI schema
 * @param log - Logger
 * @returns OpenAPI HeadersObject, or undefined if no headers or conversion fails
 */
function generateResponseHeaders({
  headersSchema,
  convertSchema,
  log,
}: {
  headersSchema: KoriSchemaBase | undefined;
  convertSchema: ConvertSchemaFn;
  log: KoriLogger;
}): HeadersObject | undefined {
  if (!headersSchema) {
    return;
  }

  const schemaObject = convertSchema({ schema: headersSchema, io: 'output' });
  if (!schemaObject?.properties) {
    if (!schemaObject) {
      log.warn('Failed to convert response headers schema', {
        provider: headersSchema.provider,
      });
    }
    return;
  }

  const headers: HeadersObject = {};
  for (const [name, headerSchemaObj] of Object.entries(schemaObject.properties)) {
    const headerSchema = headerSchemaObj as SchemaObject;
    const headerObject: HeaderObject = {
      required: schemaObject.required?.includes(name) ?? false,
      schema: headerSchema,
    };

    if (headerSchema.description !== undefined) {
      headerObject.description = headerSchema.description;
    }
    if (headerSchema.example !== undefined) {
      headerObject.example = headerSchema.example as unknown;
    }
    if (headerSchema.examples !== undefined) {
      headerObject.examples = headerSchema.examples as unknown as HeaderObject['examples'];
    }
    if (headerSchema.deprecated !== undefined) {
      headerObject.deprecated = headerSchema.deprecated;
    }

    headers[name] = headerObject;
  }

  return headers;
}

/** Reason phrases from the IANA HTTP Status Code Registry. */
const STATUS_DESCRIPTIONS = new Map<string, string>(
  Object.entries({
    '100': 'Continue',
    '101': 'Switching Protocols',
    '102': 'Processing',
    '103': 'Early Hints',
    '200': 'OK',
    '201': 'Created',
    '202': 'Accepted',
    '203': 'Non-Authoritative Information',
    '204': 'No Content',
    '205': 'Reset Content',
    '206': 'Partial Content',
    '207': 'Multi-Status',
    '208': 'Already Reported',
    '226': 'IM Used',
    '300': 'Multiple Choices',
    '301': 'Moved Permanently',
    '302': 'Found',
    '303': 'See Other',
    '304': 'Not Modified',
    '305': 'Use Proxy',
    '307': 'Temporary Redirect',
    '308': 'Permanent Redirect',
    '400': 'Bad Request',
    '401': 'Unauthorized',
    '402': 'Payment Required',
    '403': 'Forbidden',
    '404': 'Not Found',
    '405': 'Method Not Allowed',
    '406': 'Not Acceptable',
    '407': 'Proxy Authentication Required',
    '408': 'Request Timeout',
    '409': 'Conflict',
    '410': 'Gone',
    '411': 'Length Required',
    '412': 'Precondition Failed',
    '413': 'Content Too Large',
    '414': 'URI Too Long',
    '415': 'Unsupported Media Type',
    '416': 'Range Not Satisfiable',
    '417': 'Expectation Failed',
    '421': 'Misdirected Request',
    '422': 'Unprocessable Content',
    '423': 'Locked',
    '424': 'Failed Dependency',
    '425': 'Too Early',
    '426': 'Upgrade Required',
    '428': 'Precondition Required',
    '429': 'Too Many Requests',
    '431': 'Request Header Fields Too Large',
    '451': 'Unavailable For Legal Reasons',
    '500': 'Internal Server Error',
    '501': 'Not Implemented',
    '502': 'Bad Gateway',
    '503': 'Service Unavailable',
    '504': 'Gateway Timeout',
    '505': 'HTTP Version Not Supported',
    '506': 'Variant Also Negotiates',
    '507': 'Insufficient Storage',
    '508': 'Loop Detected',
    '511': 'Network Authentication Required',
  }),
);

/** Descriptions for status code ranges such as "4XX". */
const RANGE_DESCRIPTIONS = new Map<string, string>([
  ['1XX', 'Informational'],
  ['2XX', 'Success'],
  ['3XX', 'Redirection'],
  ['4XX', 'Client Error'],
  ['5XX', 'Server Error'],
]);

/**
 * Gets a default description for a given HTTP status code.
 *
 * Uses the standard reason phrase (e.g. "Conflict" for 409) or the range name
 * (e.g. "Client Error" for 4XX). Falls back to "Response" for anything else.
 *
 * @param statusCode - HTTP status code as a string
 * @returns Default description for the status code
 */
function getStatusDescription(statusCode: string): string {
  return STATUS_DESCRIPTIONS.get(statusCode) ?? RANGE_DESCRIPTIONS.get(statusCode.toUpperCase()) ?? 'Response';
}

/**
 * Generates OpenAPI ResponsesObject from Kori response schema.
 *
 * Handles two response formats:
 * - Simple response: Direct schema converted to application/json
 * - Content response: Multiple schemas with specific media types and headers
 *
 * @param schema - Kori response schema containing response definitions by status code
 * @param convertSchema - Function to convert Kori schema to OpenAPI schema
 * @param log - Logger
 * @returns OpenAPI ResponsesObject mapping status codes to response definitions
 *
 * @internal
 */
export function generateResponses({
  schema,
  convertSchema,
  log,
}: {
  schema: KoriResponseSchemaBase | undefined;
  convertSchema: ConvertSchemaFn;
  log: KoriLogger;
}): ResponsesObject | undefined {
  if (!schema?.responses) {
    return;
  }

  const responses: ResponsesObject = {};
  for (const [statusCode, entry] of Object.entries(schema.responses)) {
    if (!entry) {
      continue;
    }

    // Simple entry
    if (isKoriSchema(entry)) {
      const schemaObject = convertSchema({ schema: entry, io: 'output' });
      if (!schemaObject) {
        log.warn('Failed to convert response schema', {
          statusCode,
          provider: entry.provider,
        });
        continue;
      }

      responses[statusCode] = {
        description: getStatusDescription(statusCode),
        content: {
          'application/json': createMediaTypeObject({ schemaObject }),
        },
      };
      continue;
    }

    // Content entry
    const content: Record<string, MediaTypeObject> = {};
    for (const [mediaType, bodySchema] of Object.entries(entry.content)) {
      const schemaObject = convertSchema({ schema: bodySchema, io: 'output' });
      if (schemaObject) {
        content[mediaType] = createMediaTypeObject({ schemaObject });
      }
    }

    const headers = generateResponseHeaders({ headersSchema: entry.headers, convertSchema, log });

    const declaresNoBody = Object.keys(entry.content).length === 0;
    if (Object.keys(content).length === 0 && !headers && !declaresNoBody) {
      log.warn('Failed to convert all media types for response', {
        statusCode,
        mediaTypes: Object.keys(entry.content),
      });
      continue;
    }

    responses[statusCode] = {
      description: entry.description ?? getStatusDescription(statusCode),
      ...(headers && { headers }),
      ...(Object.keys(content).length > 0 && { content }),
    };
  }

  return Object.keys(responses).length > 0 ? responses : undefined;
}
