import { applyDecorators } from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';
import { z } from 'zod';

// DEC-027: la API publica OpenAPI y la web/plugin generan tipos desde ahí.
// Sin esto, Swagger no sabe nada de los esquemas Zod y cada requestBody
// sale como `never` en el spec generado — el mismo objeto de esquema que
// valida la petición es el que describe el body en OpenAPI, para que no
// puedan desincronizarse.
export function zodBodySchema(schema: z.ZodType) {
  return z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    // z.coerce.date() no es representable en JSON Schema tal cual; para
    // OpenAPI se documenta como lo que de verdad acepta por HTTP: un
    // string ISO 8601 que el pipe de Zod convierte a Date.
    unrepresentable: 'any',
    override: (ctx) => {
      if (ctx.zodSchema._zod.def.type === 'date') {
        ctx.jsonSchema.type = 'string';
        ctx.jsonSchema.format = 'date-time';
      }
    },
  }) as Record<string, unknown>;
}

// Documenta en OpenAPI los query params de un esquema Zod de objeto (un
// @ApiQuery por clave), para que el cliente tipado de la web los acepte.
export function ZodApiQuery(schema: z.ZodObject) {
  const json = zodBodySchema(schema) as {
    properties?: Record<string, Record<string, unknown>>;
    required?: string[];
  };
  const decorators = Object.entries(json.properties ?? {}).map(([name, prop]) =>
    ApiQuery({ name, required: false, schema: prop }),
  );
  return applyDecorators(...decorators);
}
