// Atributos del mercado (REQ-046): el `attribute_schema` de cada
// mercado es un dato (JSON Schema reducido) y de él se genera el validador zod
// de los atributos de sus productos maestros. `x-comparable` nombra el
// atributo numérico que da la cantidad comparable (W, kWh, m, páginas…).
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';

const ATTRIBUTE_KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** Postgres no guarda el carácter nulo, ni en texto ni en JSON. */
export const NO_CONTROL = [/^\P{Cc}*$/u, 'Sin caracteres de control'] as const;
const spanish = z.locales.es().localeError;

const PropertySchema = z
  .object({
    type: z.enum(['number', 'integer', 'string', 'boolean', 'array']),
    title: z.string().max(80).regex(...NO_CONTROL).optional(),
    description: z.string().max(300).regex(...NO_CONTROL).optional(),
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    enum: z.array(z.string().min(1).max(80).regex(...NO_CONTROL)).min(1).max(100).optional(),
    items: z.object({ type: z.enum(['string', 'number']) }).optional(),
  })
  .strict();

/** Forma admitida del `attribute_schema` de un mercado (contrato de PATCH /markets/{key}). */
export const AttributeSchemaDefinition = z
  .object({
    type: z.literal('object').default('object'),
    'x-comparable': z.string().optional(),
    required: z.array(z.string()).max(50).optional(),
    properties: z.record(z.string().regex(ATTRIBUTE_KEY, 'Clave en snake_case'), PropertySchema).default({}),
  })
  .strict()
  .superRefine((s, ctx) => {
    const comparable = s['x-comparable'];
    if (comparable !== undefined) {
      const prop = s.properties[comparable];
      if (!prop || (prop.type !== 'number' && prop.type !== 'integer')) {
        ctx.addIssue({ code: 'custom', path: ['x-comparable'], message: 'x-comparable debe nombrar un atributo numérico' });
      }
    }
    for (const key of s.required ?? []) {
      if (!s.properties[key]) ctx.addIssue({ code: 'custom', path: ['required'], message: `required: ${key} no es un atributo` });
    }
  });

export type AttributeSchema = z.infer<typeof AttributeSchemaDefinition>;
export type Attributes = Record<string, unknown>;

/** Lanza ZodError si el JSON guardado o recibido no es un esquema admitido. */
export function parseAttributeSchema(json: unknown): AttributeSchema {
  return AttributeSchemaDefinition.parse(json ?? {});
}

function propertyValidator(prop: z.infer<typeof PropertySchema>): z.ZodType {
  switch (prop.type) {
    case 'number':
    case 'integer': {
      let n = prop.type === 'integer' ? z.number().int() : z.number();
      if (prop.minimum !== undefined) n = n.min(prop.minimum);
      if (prop.maximum !== undefined) n = n.max(prop.maximum);
      return n;
    }
    case 'string':
      return prop.enum ? z.enum(prop.enum as [string, ...string[]]) : z.string().trim().min(1).max(200).regex(...NO_CONTROL);
    case 'boolean':
      return z.boolean();
    case 'array':
      return z.array(prop.items?.type === 'number' ? z.number() : z.string().trim().min(1).max(120).regex(...NO_CONTROL)).max(100);
  }
}

/** Validador zod generado desde el esquema: claves desconocidas no se admiten. */
export function attributesValidator(schema: AttributeSchema) {
  const required = new Set(schema.required ?? []);
  const shape: Record<string, z.ZodType> = {};
  for (const [key, prop] of Object.entries(schema.properties)) {
    const v = propertyValidator(prop);
    shape[key] = required.has(key) ? v : v.optional();
  }
  return z.object(shape).strict();
}

export type AttributeCheck = { ok: true; data: Attributes } | { ok: false; fieldErrors: Record<string, string[]> };

export function validateAttributes(schema: AttributeSchema, attributes: unknown): AttributeCheck {
  const result = attributesValidator(schema).safeParse(attributes ?? {}, { error: spanish });
  if (result.success) return { ok: true, data: result.data as Attributes };
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const keys = issue.code === 'unrecognized_keys' ? issue.keys : [String(issue.path[0] ?? '_')];
    for (const key of keys) (fieldErrors[key] ??= []).push(issue.code === 'unrecognized_keys' ? 'Atributo no definido en el mercado' : issue.message);
  }
  return { ok: false, fieldErrors };
}

/** Cantidad comparable (Decimal(18,4) como string) desde el atributo `x-comparable`. */
export function comparableQty(schema: AttributeSchema, attributes: Attributes): string | null {
  const key = schema['x-comparable'];
  if (!key) return null;
  const value = attributes[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  // String(value) -> Decimal: sin aritmética en coma flotante.
  return new Prisma.Decimal(String(value)).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP).toFixed(4);
}
