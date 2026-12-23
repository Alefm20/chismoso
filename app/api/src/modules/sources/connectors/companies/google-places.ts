import type { CompanyConnector, CompanySearchParams, DiscoveredCompany } from './types.js';

// DEC-017: Places API preparada pero DESACTIVADA. La interfaz existe para
// poder activarla en un slice futuro (GOOGLE_PLACES_ENABLED=true + clave),
// pero hoy no hace ninguna llamada real.
export const GOOGLE_PLACES_SOURCE_NAME = 'Google Places API';

export function isGooglePlacesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.GOOGLE_PLACES_ENABLED === 'true';
}

export const googlePlacesConnector: CompanyConnector = {
  sourceName: GOOGLE_PLACES_SOURCE_NAME,
  search(_params: CompanySearchParams): Promise<DiscoveredCompany[]> {
    return Promise.reject(
      new Error(
        isGooglePlacesEnabled()
          ? 'Google Places API: conector no implementado todavía (DEC-017)'
          : 'Google Places API desactivada (GOOGLE_PLACES_ENABLED != true, DEC-017)',
      ),
    );
  },
};
