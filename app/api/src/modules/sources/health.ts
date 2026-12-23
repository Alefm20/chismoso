import { findConnectorBySourceName } from './connectors/index.js';
import { findCompanyConnectorBySourceName } from './connectors/companies/index.js';
import type { SourceExecutor } from '../../generated/prisma/enums.js';

// Estado de una fuente para el catálogo: si se puede usar ya y, si no, por qué.
export type SourceHealth = 'READY' | 'MISSING_KEY' | 'NO_CONNECTOR' | 'UNAVAILABLE' | 'AGENT';

// Un fallo cuenta como «no disponible» solo si es reciente.
export const UNAVAILABLE_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface HealthSource {
  name: string;
  executor: SourceExecutor;
  lastCheckedAt: Date | null;
  lastError: string | null;
}

export function findAnyConnector(name: string) {
  return findConnectorBySourceName(name) ?? findCompanyConnectorBySourceName(name);
}

export function sourceHealth(
  source: HealthSource,
  env: Record<string, string | undefined> = process.env,
  now = new Date(),
  connector: { requiredEnv?: string[] } | undefined = findAnyConnector(source.name),
): SourceHealth {
  if (source.executor === 'AGENT') return 'AGENT';
  if (!connector) return 'NO_CONNECTOR';
  if (connector.requiredEnv?.some((key) => !env[key])) return 'MISSING_KEY';
  if (
    source.lastError &&
    source.lastCheckedAt &&
    now.getTime() - source.lastCheckedAt.getTime() < UNAVAILABLE_WINDOW_MS
  ) {
    return 'UNAVAILABLE';
  }
  return 'READY';
}
