// RULE-008: cada conector habla solo con el mecanismo oficial de su fuente
// (API/RSS pública), nunca scraping, para las fuentes de este slice.
import type { CreateOpportunityInput } from '../../opportunities/opportunities.schemas.js';
import type { ConnectorFilters } from './filter.js';

export type ConnectorOpportunity = Omit<CreateOpportunityInput, 'sourceId'>;

export interface SourceConnector {
  // Debe matchear JobSource.name tal como se registra en la fuente (sources.service.ts).
  sourceName: string;
  // Variables de entorno sin las que el conector no puede funcionar (clave).
  requiredEnv?: string[];
  fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]>;
}
