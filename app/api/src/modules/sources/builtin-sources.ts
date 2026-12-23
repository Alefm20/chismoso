import type { Prisma } from '../../generated/prisma/client.js';
import { OSM_SOURCE_NAME } from './connectors/companies/osm.js';
import { ATS_SOURCE_NAME } from './connectors/ats.js';
import { OVERTURE_SOURCE_NAME } from './connectors/companies/overture.js';

export const WEB_AGENT_SOURCE_NAME = 'Web (agente)';

// Fuentes que el sistema registra solo (al arrancar la API) para que el
// Centro de búsqueda las muestre y se puedan apagar antes del primer uso.
// Se crean una vez; después mandan los cambios que haga la persona.
export const BUILTIN_SOURCES: Prisma.JobSourceCreateInput[] = [
  {
    name: OSM_SOURCE_NAME,
    path: 'OSM',
    access: 'API',
    baseUrl: 'https://overpass-api.de/api/interpreter',
    allowedTriggers: ['MANUAL', 'AGENT'],
    purposes: ['CLIENTS', 'EMPLOYERS'],
    termsNotes:
      'Nominatim + Overpass (ODbL). Máx. 1 req/s a Nominatim, User-Agent identificado, solo búsquedas lanzadas por la persona.',
  },
  {
    name: OVERTURE_SOURCE_NAME,
    path: 'OVERTURE',
    access: 'API',
    baseUrl: 'https://docs.overturemaps.org/guides/places/',
    allowedTriggers: ['MANUAL', 'AGENT'],
    purposes: ['CLIENTS', 'EMPLOYERS'],
    termsNotes:
      'Datos abiertos de lugares (CDLA-Permissive 2.0 / Apache 2.0), con web, teléfono y email cuando se conocen. Se consultan con DuckDB sobre los Parquet públicos; la zona se geocodifica con Nominatim (1 petición). Categorías del catálogo o palabras libres.',
  },
  {
    name: WEB_AGENT_SOURCE_NAME,
    path: 'WEB_PROSPECTING',
    access: 'MANUAL',
    executor: 'AGENT',
    allowedTriggers: ['AGENT'],
    purposes: ['CLIENTS', 'EMPLOYERS'],
    termsNotes:
      'Búsqueda web del agente (WebSearch/WebFetch) sobre páginas públicas. Nunca LinkedIn ni scraping masivo (RULE-008). La abre y cierra el agente.',
  },
  // Portales de empleo con API pública y gratuita (sin clave, RULE-008).
  {
    name: 'Himalayas',
    path: 'PORTAL',
    access: 'API',
    baseUrl: 'https://himalayas.app/jobs/api',
    allowedTriggers: ['MANUAL', 'AGENT', 'SCHEDULED'],
    purposes: ['JOBS'],
    termsNotes: 'API pública sin clave. Máx. 20 por página; responde 429 si se abusa. Remoto, con salarios.',
  },
  {
    name: 'Get on Board',
    path: 'PORTAL',
    access: 'API',
    baseUrl: 'https://www.getonbrd.com/api/v0',
    allowedTriggers: ['MANUAL', 'AGENT', 'SCHEDULED'],
    purposes: ['JOBS'],
    termsNotes: 'API pública sin clave. Citar a Get on Board y enlazar cada oferta a su página. Tech en España y Latinoamérica.',
  },
  {
    name: 'Remotive',
    path: 'PORTAL',
    access: 'API',
    baseUrl: 'https://remotive.com/api/remote-jobs',
    allowedTriggers: ['MANUAL', 'AGENT', 'SCHEDULED'],
    purposes: ['JOBS'],
    termsNotes: 'API pública sin clave. Ofertas con 24 h de retraso; citar a Remotive y enlazar; no reenviar a terceros. ~2 peticiones/min.',
  },
  {
    name: 'HN Who is hiring',
    path: 'PORTAL',
    access: 'API',
    baseUrl: 'https://hn.algolia.com/api/v1',
    allowedTriggers: ['MANUAL', 'AGENT', 'SCHEDULED'],
    purposes: ['JOBS'],
    termsNotes: 'Hilo mensual «Ask HN: Who is hiring?» vía la API pública de Algolia. Ofertas directas de empresas.',
  },
  {
    name: 'Working Nomads',
    path: 'PORTAL',
    access: 'FEED',
    baseUrl: 'https://www.workingnomads.com/api/exposed_jobs/',
    allowedTriggers: ['MANUAL', 'AGENT', 'SCHEDULED'],
    purposes: ['JOBS'],
    termsNotes: 'Feed JSON público (~40 últimas ofertas remotas). Sus términos prohíben usarlo para un producto competidor; uso personal.',
  },
  {
    name: 'Tecnoempleo',
    path: 'PORTAL',
    access: 'CAREERS_PAGE',
    baseUrl: 'https://www.tecnoempleo.com',
    // Scraping: nunca programado (CON-009), solo a petición.
    allowedTriggers: ['MANUAL', 'AGENT'],
    purposes: ['JOBS'],
    termsNotes:
      'Scraping con Maxun (RULE-008): robots.txt no bloquea las ofertas y sus normas de uso no lo prohíben (revisado 2026-11-23). Solo listados públicos, una ejecución por búsqueda, enlace a la oferta original. Necesita MAXUN_API_URL, MAXUN_API_KEY y MAXUN_TECNOEMPLEO_ROBOT_ID.',
  },
  {
    name: ATS_SOURCE_NAME,
    path: 'PORTAL',
    access: 'API',
    allowedTriggers: ['MANUAL', 'AGENT', 'SCHEDULED'],
    purposes: ['JOBS', 'EMPLOYERS'],
    termsNotes:
      'Vacantes oficiales de tus empresas objetivo que publican en Greenhouse, Lever o Ashby (APIs públicas de solo lectura). El tablero se detecta al investigar la web de la empresa.',
  },
];
