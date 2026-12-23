import { z } from 'zod';
import { COMPANY_CATEGORY_KEYS } from '../sources/connectors/companies/company-categories.js';
import { OSM_MAX_RESULTS } from '../sources/connectors/companies/osm.js';
import { companyRelationshipSchema } from '../company-targets/company-targets.schemas.js';

// Búsqueda de empresas lanzada por la persona (CON-009: nada programado).
export const launchCompanySearchSchema = z.object({
  categories: z.array(z.enum(COMPANY_CATEGORY_KEYS)).min(1),
  zone: z.string().trim().min(2).max(200),
  relationship: companyRelationshipSchema.default('CLIENT'),
  limit: z.number().int().min(1).max(OSM_MAX_RESULTS).default(50),
});
export type LaunchCompanySearchInput = z.infer<typeof launchCompanySearchSchema>;

// Lo que el worker lee de SearchDefinition.filters para una búsqueda OSM.
export interface CompanySearchFilters {
  kind: 'companies';
  relationship: 'EMPLOYER' | 'CLIENT' | 'BOTH';
  limit: number;
}

// Búsqueda web del agente (fuente «Web (agente)»): criterios que usará con
// WebSearch, registrados en el Centro de búsqueda antes de buscar.
export const launchAgentWebSearchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  terms: z.array(z.string().trim().min(1)).default([]),
  zones: z.array(z.string().trim().min(1)).default([]),
  technologies: z.array(z.string().trim().min(1)).default([]),
  relationship: companyRelationshipSchema.default('EMPLOYER'),
});
export type LaunchAgentWebSearchInput = z.infer<typeof launchAgentWebSearchSchema>;
