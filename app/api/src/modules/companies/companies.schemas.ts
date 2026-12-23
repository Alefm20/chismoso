import { z } from 'zod';

export const companyTypeSchema = z.enum([
  'STARTUP',
  'AGENCY',
  'SMB',
  'ENTERPRISE',
  'PUBLIC',
  'NONPROFIT',
  'OTHER',
]);

export const COMPANY_TECHNOLOGIES_MAX = 50;
export const COMPANY_TECHNOLOGY_MAX_LENGTH = 60;

// Solo http/https: website y linkedinUrl se pintan como enlaces en el
// dashboard; `javascript:` u otros esquemas serían un vector XSS.
export const httpUrlSchema = z
  .string()
  .max(2048)
  .url()
  .refine((v) => /^https?:\/\//i.test(v), { message: 'solo URLs http o https' });

// Tecnologías: el servicio las guarda sin espacios sobrantes y sin
// duplicados que solo difieren en mayúsculas (normalizeTechnologies, se
// conserva la primera grafía); el filtro de la tabla compara sin distinguir
// mayúsculas (company-targets.service.ts). Sin .transform aquí para que el
// esquema siga siendo representable en OpenAPI.
export const technologiesSchema = z
  .array(z.string().trim().min(1).max(COMPANY_TECHNOLOGY_MAX_LENGTH))
  .max(COMPANY_TECHNOLOGIES_MAX);

export function normalizeTechnologies(input: string[]) {
  const values = input.map((v) => v.trim()).filter(Boolean);
  const seen = new Set<string>();
  return values.filter((v) => {
    const key = v.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Campos descriptivos de Company (DEC-042). Todos opcionales: la ficha se
// completa poco a poco (alta manual, OSM, asistente…).
export const companyProfileFieldsSchema = z.object({
  type: companyTypeSchema.optional(),
  industry: z.string().max(200).optional(),
  size: z.string().max(20).optional(),
  country: z.string().max(200).optional(),
  city: z.string().max(200).optional(),
  address: z.string().max(500).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  technologies: technologiesSchema.optional(),
  linkedinUrl: httpUrlSchema.optional(),
  description: z.string().max(5000).optional(),
  phone: z.string().max(50).optional(),
});

export const createCompanySchema = z
  .object({
    name: z.string().trim().min(1).max(300),
    domain: z.string().max(253).optional(),
    mapsPlaceId: z.string().max(300).optional(),
    normalizedNameLocation: z.string().max(600).optional(),
    osmId: z.string().max(100).optional(),
    website: httpUrlSchema.optional(),
  })
  .extend(companyProfileFieldsSchema.shape);
export type CreateCompanyInput = z.infer<typeof createCompanySchema>;

// PATCH: `null` vacía un campo opcional (technologies: null deja la lista
// vacía). Body vacío -> 400; si nada cambia respecto a lo guardado, 200 sin
// evento de auditoría (companies.service.ts).
const nullableProfileShape = Object.fromEntries(
  Object.entries(companyProfileFieldsSchema.shape).map(([k, v]) => [k, v.unwrap().nullable().optional()]),
) as {
  [K in keyof typeof companyProfileFieldsSchema.shape]: z.ZodOptional<
    z.ZodNullable<ReturnType<(typeof companyProfileFieldsSchema.shape)[K]['unwrap']>>
  >;
};

export const updateCompanySchema = z
  .object({
    ...nullableProfileShape,
    name: z.string().trim().min(1).max(300).optional(),
    website: httpUrlSchema.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'indica al menos un campo' });
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;

export const createContactChannelSchema = z.object({
  type: z.enum(['EMAIL', 'FORM', 'OTHER']),
  value: z.string().min(1),
  personName: z.string().optional(),
  role: z.string().optional(),
  sourceUrl: z.string().url().optional(),
});
export type CreateContactChannelInput = z.infer<typeof createContactChannelSchema>;
