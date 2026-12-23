import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// S1-A (REQ-115, REQ-110): el dominio anterior (empleo, correo, mapa y empresas)
// salió del árbol; vive en la etiqueta git legado-findwork. Este test impide que vuelva.
const ROOT = process.cwd();

const RETIRED_MODULES = [
  'applications', 'application-email', 'approvals', 'assessments', 'communications', 'companies',
  'company-enrichment', 'company-searches', 'company-targets', 'do-not-contact', 'drafts', 'email-templates',
  'evidence', 'follow-ups', 'hiring-signals', 'interviews', 'mail-auth', 'offer-research', 'opportunities',
  'profile', 'scoring-config', 'search-definitions', 'sources',
];

const RETIRED_WORDS: [string, RegExp][] = [
  ['entrevistas', /interview|entrevista/i],
  ['ofertas de empleo', /opportunit|vacante|\bempleos?\b|job_?offer|offer_?research/i],
  ['candidaturas', /job_?application|application_?(package|email)|candidat(e|ura)/i],
  ['perfil y CV', /professional_?fact|resume_?(document|draft|version|brief)|job_?preference|\bCV\b/i],
  ['correo', /gmail|googleapis|mail_?(message|thread|account|auth|sync)|send_?(queue|guard|attempt)|queued_?send|email_?draft/i],
  ['contacto a empresas', /outreach|do_?not_?contact|follow_?up|contact_?channel/i],
  ['empresas antiguas', /company_?(id|target|search|enrichment|research)|propose_companies|(enrich|list|get)_compan|prospect(o|ar|ing|_)|clasificador-(clientes|empleadores)|\bemployer\b/i],
  ['buscadores', /search_?definition|discovery_?run|trigger_search|start_web_search|osm_search|overture|duckdb|adzuna|greenhouse|google_?places/i],
  ['evaluación', /scoring_?config|hiring_?signal|evidence_?(record|link)|assessments?\b/i],
  ['búsqueda de trabajo', /reclutad|recruit|postulaci[oó]n|curr[ií]cul|cover_?letter|carta de presentaci|salario|salary|job_?(source|search|board|opening)/i],
  ['skills y plugins antiguos', /buscar-emple|buscador-emple|evaluar-empresa|evaluador-empresa|investigar-empresa|gestionar-correos|ingenieria-cv|findwork-(busqueda|perfil|correo|empresas)/i],
  ['variables con el nombre anterior', /FINDWORK_/],
];

// core/system-settings conserva las claves de política guardadas en la base y usadas por
// la pantalla de ajustes; las sustituye el encargo de objetivos y autonomía (S14-B).
const PENDING = ['src/core/system-settings/system-settings.schemas.ts', 'src/core/system-settings/system-settings.service.spec.ts'];
// Este archivo nombra lo que busca.
const SELF = 'test/sin-legado.spec.ts';

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'generated' ? [] : files(path);
    return [path];
  });
}

describe('sin legado', () => {
  it.each(RETIRED_MODULES)('no queda el módulo %s', (name) => {
    expect(existsSync(join(ROOT, 'src/modules', name))).toBe(false);
  });

  const targets = [...files(join(ROOT, 'src')), ...files(join(ROOT, 'test')), join(ROOT, 'prisma/schema.prisma')]
    .map((path) => ({ path: relative(ROOT, path), lines: readFileSync(path, 'utf8').split('\n') }))
    .filter((f) => f.path !== SELF && !PENDING.includes(f.path));

  it.each(RETIRED_WORDS)('src, test y schema.prisma no nombran: %s', (_area, pattern) => {
    const hits = targets.flatMap((f) => f.lines.flatMap((line, i) => (pattern.test(line) ? [`${f.path}:${i + 1}`] : [])));
    expect(hits).toEqual([]);
  });

  it('las excepciones siguen existiendo y siguen haciendo falta', () => {
    for (const p of PENDING) {
      const text = readFileSync(join(ROOT, p), 'utf8');
      expect(RETIRED_WORDS.some(([, w]) => w.test(text)), p).toBe(true);
    }
  });
});
