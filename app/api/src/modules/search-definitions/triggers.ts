import { findConnectorBySourceName } from '../sources/connectors/index.js';
import { findCompanyConnectorBySourceName } from '../sources/connectors/companies/index.js';
import type {
  SearchFrequency,
  SourcePurpose,
  SourceAccess,
  SourceExecutor,
  SourcePath,
  TriggerKind,
} from '../../generated/prisma/enums.js';

export const TRIGGER_KINDS = ['MANUAL', 'AGENT', 'SCHEDULED'] as const;
export const SEARCH_FREQUENCIES = ['DAILY', 'EVERY_12H', 'WEEKLY'] as const;
export const SOURCE_PURPOSES = ['JOBS', 'CLIENTS', 'EMPLOYERS'] as const;

// Los portales sirven para buscar trabajo; los mapas y la web, para clientes
// y empleadores. Se puede cambiar por fuente.
export function defaultPurposes(path: SourcePath): SourcePurpose[] {
  return path === 'PORTAL' ? ['JOBS'] : ['CLIENTS', 'EMPLOYERS'];
}

// Relación de empresa (OSM, web del agente) → objetivo de la búsqueda.
export function purposeForRelationship(relationship: 'CLIENT' | 'EMPLOYER' | 'BOTH'): SourcePurpose {
  return relationship === 'EMPLOYER' ? 'EMPLOYERS' : 'CLIENTS';
}

// Solo los portales con API/FEED/RSS se pueden programar: OSM y Google Maps
// piden búsquedas lanzadas por la persona (términos de uso), y la
// prospección web nunca se programa (CON-009).
export function defaultAllowedTriggers(path: SourcePath, access: SourceAccess): TriggerKind[] {
  if (path === 'PORTAL' && (access === 'API' || access === 'FEED' || access === 'RSS')) {
    return ['MANUAL', 'AGENT', 'SCHEDULED'];
  }
  return ['MANUAL', 'AGENT'];
}

const FREQUENCY_MS: Record<SearchFrequency, number> = {
  DAILY: 24 * 60 * 60 * 1000,
  EVERY_12H: 12 * 60 * 60 * 1000,
  WEEKLY: 7 * 24 * 60 * 60 * 1000,
};

export function computeNextRunAt(frequency: SearchFrequency, from: Date): Date {
  return new Date(from.getTime() + FREQUENCY_MS[frequency]);
}

// Ventana de programación a la que pertenece un instante: sirve de clave de
// idempotencia para que dos workers (o un reinicio) no lancen dos veces la
// misma ejecución programada.
export function scheduleWindowKey(frequency: SearchFrequency, at: Date): number {
  return Math.floor(at.getTime() / FREQUENCY_MS[frequency]);
}

// ¿Hay quien consulte esta fuente? Las de executor AGENT las consulta el
// agente; las de WORKER necesitan un conector registrado.
export function hasExecutor(source: { name: string; executor: SourceExecutor }): boolean {
  if (source.executor === 'AGENT') return true;
  return Boolean(findConnectorBySourceName(source.name) ?? findCompanyConnectorBySourceName(source.name));
}

export interface TriggerCheckSource {
  name: string;
  enabled: boolean;
  allowedTriggers: TriggerKind[];
}

// Motivos por los que una fuente no se puede lanzar con ese activador.
export function sourceBlockReason(source: TriggerCheckSource, trigger: TriggerKind): string | null {
  if (!source.enabled) return `la fuente «${source.name}» está desactivada`;
  if (!source.allowedTriggers.includes(trigger)) {
    return `la fuente «${source.name}» no admite el activador ${trigger}`;
  }
  return null;
}
