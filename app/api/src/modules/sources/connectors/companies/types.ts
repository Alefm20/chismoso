// Conectores de empresas (vía OSM / Places), separados de los de ofertas:
// devuelven negocios con ubicación, no JobOpportunity. RULE-008: solo APIs
// oficiales/abiertas; nunca scraping de Google Maps.
export interface CompanySearchParams {
  // Claves del catálogo (company-categories.ts), p.ej. "restaurantes".
  categories: string[];
  // Zona en texto libre ("Valencia, España"); el conector la geocodifica.
  zone: string;
  // Máximo de negocios devueltos por búsqueda.
  limit: number;
  // Parada de emergencia (AC14): se consulta entre consultas de una búsqueda
  // larga; si devuelve true, el conector corta con SearchStoppedError.
  shouldStop?: () => Promise<boolean>;
  // Fallos parciales (una consulta falló, otras trajeron resultados).
  onWarning?: (warning: string) => void;
}

// La búsqueda se interrumpió por la parada: el run debe quedar abierto, sin
// resultado ni fallo, para retomarse cuando se levante.
export class SearchStoppedError extends Error {
  constructor() {
    super('búsqueda detenida por la parada de emergencia');
    this.name = 'SearchStoppedError';
  }
}

export interface DiscoveredCompany {
  name: string;
  lat: number;
  lng: number;
  address?: string;
  city?: string;
  country?: string;
  website?: string;
  phone?: string;
  email?: string;
  // Clave de reconciliación (RULE-013): "node/123", "way/456"…
  osmId?: string;
  // Etiqueta amigable de la categoría del catálogo que lo encontró.
  category?: string;
}

export interface CompanyConnector {
  // Debe matchear JobSource.name de la fuente registrada.
  sourceName: string;
  requiredEnv?: string[];
  search(params: CompanySearchParams): Promise<DiscoveredCompany[]>;
}
