import { osmCompanyConnector } from './osm.js';
import { overtureCompanyConnector } from './overture.js';
import type { CompanyConnector } from './types.js';

// Places API (google-places.ts) no se registra: está desactivada (DEC-017).
export const COMPANY_CONNECTORS: CompanyConnector[] = [osmCompanyConnector, overtureCompanyConnector];

export function findCompanyConnectorBySourceName(name: string): CompanyConnector | undefined {
  return COMPANY_CONNECTORS.find((c) => c.sourceName === name);
}

export type { CompanyConnector, CompanySearchParams, DiscoveredCompany } from './types.js';
