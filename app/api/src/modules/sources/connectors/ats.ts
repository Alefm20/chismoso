import { matchesFilters, type ConnectorFilters } from './filter.js';
import { htmlToText, PORTAL_USER_AGENT, toContractType } from './html.js';
import type { ConnectorOpportunity, SourceConnector } from './types.js';

// Vacantes oficiales de las empresas objetivo que publican en Greenhouse,
// Lever o Ashby: APIs públicas de solo lectura, sin clave (RULE-008). El
// tablero de cada empresa se detecta al investigar su web (enrichment).
export const ATS_SOURCE_NAME = 'Vacantes de empresas (ATS)';

export type AtsProvider = 'GREENHOUSE' | 'LEVER' | 'ASHBY';
export interface AtsBoard {
  provider: AtsProvider;
  token: string;
}
export interface AtsCompanyBoards {
  companyName: string;
  boards: AtsBoard[];
}

const HOSTS: { provider: AtsProvider; hosts: string[] }[] = [
  { provider: 'GREENHOUSE', hosts: ['boards.greenhouse.io', 'job-boards.greenhouse.io', 'job-boards.eu.greenhouse.io'] },
  { provider: 'LEVER', hosts: ['jobs.lever.co', 'jobs.eu.lever.co'] },
  { provider: 'ASHBY', hosts: ['jobs.ashbyhq.com'] },
];
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

export function detectAtsBoards(urls: string[]): AtsBoard[] {
  const found = new Map<string, AtsBoard>();
  for (const raw of urls) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    const entry = HOSTS.find((h) => h.hosts.includes(url.hostname.toLowerCase()));
    const token = url.pathname.split('/').filter(Boolean)[0];
    if (!entry || !token || !TOKEN.test(token)) continue;
    found.set(`${entry.provider}:${token.toLowerCase()}`, { provider: entry.provider, token });
  }
  return [...found.values()];
}

async function getJson<T>(url: string, label: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': PORTAL_USER_AGENT } });
  if (!res.ok) throw new Error(`${label} respondió ${res.status}`);
  return (await res.json()) as T;
}

const modalityFrom = (text: string | undefined, remote?: boolean) =>
  remote || /remote|remoto/i.test(text ?? '') ? 'remote' : /hybrid|híbrido/i.test(text ?? '') ? 'hybrid' : undefined;

export async function fetchAtsBoard(board: AtsBoard, companyName: string): Promise<ConnectorOpportunity[]> {
  const company = { name: companyName };
  const token = encodeURIComponent(board.token);
  if (board.provider === 'GREENHOUSE') {
    const body = await getJson<{
      jobs?: { title?: string; absolute_url?: string; location?: { name?: string }; content?: string; first_published?: string }[];
    }>(`https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`, `Greenhouse (${board.token})`);
    return (body.jobs ?? [])
      .filter((j) => j.title && j.absolute_url)
      .map((j) => ({
        company,
        title: j.title!.trim(),
        // Greenhouse devuelve el HTML escapado: se desescapa dos veces.
        description: htmlToText(htmlToText(j.content)) || undefined,
        technologies: [],
        modality: modalityFrom(j.location?.name),
        location: j.location?.name || undefined,
        originalUrl: j.absolute_url!,
        publishedAt: j.first_published ? new Date(j.first_published) : undefined,
      }));
  }
  if (board.provider === 'LEVER') {
    const body = await getJson<
      {
        text?: string;
        hostedUrl?: string;
        categories?: { location?: string; commitment?: string };
        workplaceType?: string;
        descriptionPlain?: string;
        createdAt?: number;
      }[]
    >(`https://api.lever.co/v0/postings/${token}?mode=json`, `Lever (${board.token})`);
    return body
      .filter((j) => j.text && j.hostedUrl)
      .map((j) => ({
        company,
        title: j.text!.trim(),
        description: j.descriptionPlain || undefined,
        technologies: [],
        modality: modalityFrom(j.workplaceType ?? j.categories?.location),
        location: j.categories?.location || undefined,
        contractType: toContractType(j.categories?.commitment),
        originalUrl: j.hostedUrl!,
        publishedAt: j.createdAt ? new Date(j.createdAt) : undefined,
      }));
  }
  const body = await getJson<{
    jobs?: {
      title?: string;
      jobUrl?: string;
      location?: string;
      isRemote?: boolean;
      workplaceType?: string;
      employmentType?: string;
      descriptionPlain?: string;
      publishedAt?: string;
    }[];
  }>(`https://api.ashbyhq.com/posting-api/job-board/${token}`, `Ashby (${board.token})`);
  return (body.jobs ?? [])
    .filter((j) => j.title && j.jobUrl)
    .map((j) => ({
      company,
      title: j.title!.trim(),
      description: j.descriptionPlain || undefined,
      technologies: [],
      modality: modalityFrom(j.workplaceType, j.isRemote),
      location: j.location || undefined,
      contractType: toContractType(j.employmentType?.replace(/([a-z])([A-Z])/g, '$1 $2')),
      originalUrl: j.jobUrl!,
      publishedAt: j.publishedAt ? new Date(j.publishedAt) : undefined,
    }));
}

// Las empresas con tablero conocido vienen de la base de datos; el módulo
// que tiene Prisma (API y worker) registra el proveedor al arrancar.
let boardsProvider: (() => Promise<AtsCompanyBoards[]>) | null = null;
export function configureAtsConnector(provider: () => Promise<AtsCompanyBoards[]>) {
  boardsProvider = provider;
}

export const atsConnector: SourceConnector = {
  sourceName: ATS_SOURCE_NAME,
  async fetch(filters?: ConnectorFilters): Promise<ConnectorOpportunity[]> {
    if (!boardsProvider) throw new Error('ATS: proveedor de empresas no configurado');
    const companies = await boardsProvider();
    const jobs: ConnectorOpportunity[] = [];
    const errors: string[] = [];
    // Un tablero caído o retirado no impide leer el resto.
    for (const { companyName, boards } of companies) {
      for (const board of boards) {
        try {
          jobs.push(...(await fetchAtsBoard(board, companyName)));
        } catch (err) {
          errors.push((err as Error).message);
        }
      }
    }
    if (jobs.length === 0 && errors.length > 0) throw new Error(`ATS: ${errors.join(' · ')}`);
    return jobs.filter((j) => matchesFilters(j, filters));
  },
};
