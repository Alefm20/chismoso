import { load } from 'cheerio';

// Texto plano a partir del HTML (o entidades) que devuelven los portales.
export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  return load(`<div>${html.replace(/<(br|p|li)\b[^>]*>/gi, '\n$&')}</div>`)
    .text()
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const PORTAL_USER_AGENT = 'FindWork/1.0 (personal job search tool)';

// Tipo de contrato de los portales («Full Time», «full_time», «Part-time»,
// «Contractor»…) → el enum de CreateOpportunityInput.
export function toContractType(value: string | null | undefined): 'full_time' | 'part_time' | 'hourly' | undefined {
  if (!value) return undefined;
  const v = value.toLowerCase();
  if (/part/.test(v)) return 'part_time';
  if (/full/.test(v)) return 'full_time';
  if (/hour|contract|freelance/.test(v)) return 'hourly';
  return undefined;
}
