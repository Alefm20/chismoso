import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ApiClient } from './api-client.js';
import { registerApplicationTools } from './application-tools.js';
import { registerMailTools } from './mail-tools.js';
import { registerPlanTools } from './plan-tools.js';
import { registerOfferTools } from './offer-tools.js';
import { registerOutreachTools } from './outreach-tools.js';
import { registerProfileTools } from './profile-tools.js';

interface ResumeRow {
  id: string;
  version: number;
  format: string;
  sizeBytes: number;
  createdAt: string;
}

const resumeSummary = (r: ResumeRow) => ({
  id: r.id,
  version: r.version,
  format: r.format,
  sizeBytes: r.sizeBytes,
  createdAt: r.createdAt,
});

export interface ServerOptions {
  /**
   * Tools que se registran. Sin definir, todas (uso directo del plugin en
   * Claude Code). El asistente del dashboard la fija por ámbito: las tools que
   * no se registran no existen para Claude ni ocupan contexto.
   */
  allowedTools?: ReadonlySet<string> | null;
  /** Conversación del asistente: se adjunta a las propuestas para rastrearlas. */
  sessionId?: string;
}

/** `FINDWORK_TOOLS="a,b"` → conjunto; sin definir → null (todas). Definida pero vacía → ninguna. */
export function parseAllowedTools(raw: string | undefined): Set<string> | null {
  if (raw === undefined) return null;
  return new Set(
    raw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
  );
}

export function createServer(api: ApiClient, options: ServerOptions = {}) {
  const server = new McpServer({ name: 'findwork', version: '0.1.0' });
  const allowed = options.allowedTools ?? null;
  if (allowed) {
    // Todas las altas pasan por registerTool (también el helper readTool).
    const register = server.registerTool.bind(server) as unknown as (name: string, ...rest: unknown[]) => unknown;
    (server as unknown as { registerTool: typeof register }).registerTool = (name, ...rest) =>
      allowed.has(name) ? register(name, ...rest) : undefined;
  }

  server.registerTool(
    'system_health',
    {
      title: 'Estado de FindWork',
      description:
        'Comprueba que la API de FindWork y su base de datos responden. Úsala antes de trabajar si sospechas que los servidores no están arrancados.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const health = await api.get<{ status: string; db: string }>('/health');
        return { content: [{ type: 'text', text: JSON.stringify(health) }] };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `FindWork API no disponible: ${(err as Error).message}. ¿Están arrancados los servidores (npm run dev en findwork-api)?`,
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    'trigger_search',
    {
      title: 'Disparar búsqueda de oportunidades',
      description:
        'Lanza una búsqueda del Centro de búsqueda (ver list_search_definitions para sus IDs) con el activador AGENT. Abre un DiscoveryRun por fuente; el worker los procesa en segundo plano y las oportunidades nuevas aparecen en el dashboard. Si la búsqueda o alguna fuente no admite al agente o está desactivada, el Centro la rechaza y el error dice por qué: díselo a la persona, no lo esquives.',
      inputSchema: z.object({
        searchDefinitionId: z.string().uuid().describe('ID de la SearchDefinition a disparar'),
      }),
    },
    async ({ searchDefinitionId }) => {
      try {
        const runs = await api.post<unknown[]>(`/search-definitions/${searchDefinitionId}/runs`, {
          trigger: 'AGENT',
        });
        return {
          content: [
            {
              type: 'text',
              text: `Se abrieron ${runs.length} DiscoveryRun. El worker los procesa en segundo plano.`,
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [{ type: 'text', text: `No se pudo disparar la búsqueda: ${(err as Error).message}` }],
        };
      }
    },
  );

  // --- Slice S4 (DEC-042): herramientas del asistente del dashboard. ---
  // Todas pasan por la API (DEC-016); ninguna envía ni contacta (DEC-019).
  const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }] });
  const fail = (what: string, err: unknown) => ({
    isError: true,
    content: [{ type: 'text' as const, text: `${what}: ${(err as Error).message}` }],
  });
  const relationship = z.enum(['EMPLOYER', 'CLIENT', 'BOTH']);
  const companyFields = {
    name: z.string().min(1).max(300).describe('Nombre de la empresa'),
    // Acaba en un href del dashboard: solo http/https (nada de javascript:/data:).
    website: z
      .string()
      .url()
      .regex(/^https?:\/\//i, 'solo http/https')
      .optional()
      .describe('Web (http/https)'),
    city: z.string().max(200).optional(),
    country: z.string().max(200).optional(),
    industry: z.string().max(200).optional(),
    technologies: z.array(z.string().max(60)).max(30).optional(),
    description: z.string().max(2000).optional(),
  };

  // Investigación de prospecto (S3). Los máximos los impone también la API;
  // fitScore lo calcula el servidor como suma del desglose.
  const httpUrl = z.string().url().regex(/^https?:\/\//i, 'solo http/https');
  const criterionReason = z.object({
    reason: z.string().trim().min(1).max(300).describe('Motivo de la puntuación del criterio'),
    evidenceUrls: z.array(httpUrl).max(10).default([]).describe('Páginas ya leídas que la sostienen (máx. 10)'),
  });
  const researchFields = {
    scoreBreakdown: z
      .object({
        services: z.number().int().min(0).max(25).describe('Servicios que la persona puede ofrecer (0-25)'),
        need: z.number().int().min(0).max(25).describe('Necesidad: alta solo si es DEMONSTRATED con evidencia (0-25)'),
        economic: z.number().int().min(0).max(15).describe('Capacidad económica (0-15)'),
        contact: z.number().int().min(0).max(10).describe('Contacto público verificable (0-10)'),
        external: z.number().int().min(0).max(15).describe('Señales externas: crecimiento, vacantes, noticias (0-15)'),
        location: z.number().int().min(0).max(10).describe('Ubicación respecto a la persona (0-10)'),
      })
      .optional()
      .describe('Rúbrica 0-100; el total lo calcula el servidor'),
    scoreRationale: z
      .object(
        Object.fromEntries(
          (['services', 'need', 'economic', 'contact', 'external', 'location'] as const).map((k) => [k, criterionReason.optional()]),
        ) as Record<'services' | 'need' | 'economic' | 'contact' | 'external' | 'location', z.ZodOptional<typeof criterionReason>>,
      )
      .optional()
      .describe('Motivo por criterio de la rúbrica; contact y location los recalcula el servidor'),
    need: z.string().max(2000).optional().describe('Necesidad detectada'),
    needKind: z.enum(['DEMONSTRATED', 'INFERRED']).optional().describe('DEMONSTRATED solo con evidencia FACT'),
    offer: z.string().max(2000).optional().describe('Servicio concreto a ofrecer'),
    fitRationale: z.string().max(2000).optional().describe('Por qué encaja el perfil de la persona'),
    confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
    district: z.string().max(200).optional().describe('Alcaldía o municipio'),
    metroArea: z.string().max(100).optional().describe('CDMX, ZM (zona metropolitana), REMOTE u otra zona'),
    evidence: z
      .array(
        z.object({
          url: httpUrl.describe('Página pública ya leída'),
          excerpt: z.string().min(1).max(1000).describe('Cita literal o resumen fiel'),
          type: z.enum(['FACT', 'INFERENCE']),
        }),
      )
      .max(50)
      .optional(),
    contacts: z
      .array(
        z.object({
          type: z.enum(['EMAIL', 'FORM', 'OTHER']),
          value: z.string().min(1).max(500),
          personName: z.string().max(200).optional(),
          role: z.string().max(200).optional(),
          sourceUrl: httpUrl.describe('Página pública donde aparece (obligatoria; nunca inventes contactos)'),
        }),
      )
      .max(20)
      .optional(),
  };
  const researchKeys = Object.keys(researchFields) as (keyof typeof researchFields)[];
  const pickResearch = (args: Record<string, unknown>) => {
    const research: Record<string, unknown> = {};
    const rest: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(args)) {
      if (v === undefined) continue;
      if ((researchKeys as string[]).includes(k)) research[k] = v;
      else rest[k] = v;
    }
    return { research, rest };
  };

  server.registerTool(
    'get_profile',
    {
      title: 'Perfil de la persona',
      description:
        'Resumen del perfil: tecnologías, preferencias de búsqueda, versiones de CV subidas (usa read_resume para leer su texto) y recuento de hechos por estado.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const [skills, prefs, resumes, facts] = await Promise.all([
          api.get<{ technology: { name: string } }[]>('/profile/skills'),
          api.get<{ data?: unknown } | null>('/profile/preferences'),
          api.get<ResumeRow[] | null>('/profile/resume'),
          api.get<{ status: string }[] | null>('/profile/facts'),
        ]);
        const factsByStatus: Record<string, number> = {};
        for (const f of facts ?? []) factsByStatus[f.status] = (factsByStatus[f.status] ?? 0) + 1;
        return ok({
          technologies: (skills ?? []).map((s) => s.technology.name),
          preferences: prefs?.data ?? null,
          resumes: (resumes ?? []).map(resumeSummary),
          facts: { total: facts?.length ?? 0, byStatus: factsByStatus },
        });
      } catch (err) {
        return fail('No se pudo leer el perfil', err);
      }
    },
  );

  server.registerTool(
    'search_companies',
    {
      title: 'Buscar empresas guardadas',
      description:
        'Busca entre las empresas ya guardadas en FindWork (targets). Úsala antes de crear una para no duplicar.',
      inputSchema: z.object({
        q: z.string().max(200).optional().describe('Texto libre (nombre, dominio)'),
        relationship: relationship.optional(),
        industry: z.string().max(200).optional(),
        city: z.string().max(200).optional(),
        country: z.string().max(200).optional(),
        technologies: z.array(z.string().max(60)).max(30).optional(),
        status: z.enum(['NEW', 'RESEARCHED', 'CONTACTED', 'DISCARDED']).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(args)) {
        if (v === undefined) continue;
        params.set(k, Array.isArray(v) ? v.join(',') : String(v));
      }
      if (!params.has('pageSize')) params.set('pageSize', '20');
      try {
        return ok(await api.get(`/company-targets?${params.toString()}`));
      } catch (err) {
        return fail('No se pudieron buscar empresas', err);
      }
    },
  );

  server.registerTool(
    'propose_companies',
    {
      title: 'Proponer empresas',
      description:
        'Muestra a la persona una lista de empresas sugeridas como tarjetas, SIN guardarlas. Ella decide si añadirlas.',
      inputSchema: z.object({
        companies: z
          .array(
            z.object({
              ...companyFields,
              relationship: relationship.optional(),
              reason: z.string().max(500).optional().describe('Por qué encaja'),
            }),
          )
          .min(1)
          .max(20),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ companies }) => ok({ companies }),
  );

  server.registerTool(
    'create_company_target',
    {
      title: 'Guardar empresa',
      description:
        'Guarda una empresa en FindWork (descubierta por el asistente). Solo si la persona lo pide o lo acepta. Puede llevar la investigación: desglose de puntuación, necesidad (DEMONSTRATED/INFERRED), servicio a ofrecer, encaje, alcaldía/zona, evidencia y contactos (cada contacto con sourceUrl). Devuelve `evidence` y `contacts` con sus ids (para prepare_outreach_email).',
      inputSchema: z.object({
        ...companyFields,
        address: z.string().max(500).optional(),
        linkedinUrl: httpUrl
          .optional()
          .describe('Solo si aparece en una fuente pública ya leída; nunca busques en LinkedIn'),
        ...researchFields,
        relationship: relationship.default('CLIENT'),
        reason: z.string().max(2000).optional(),
        searchDefinitionId: z
          .string()
          .uuid()
          .optional()
          .describe('ID de la búsqueda web abierta con start_web_search, para vincular la empresa a ella'),
      }),
    },
    async ({ relationship: rel, reason, searchDefinitionId, ...fields }) => {
      const { research, rest: company } = pickResearch(fields);
      try {
        const target = await api.post<{
          id: string;
          companyId: string;
          relationship: string;
          reason?: string | null;
          fitScore?: number | null;
          evidence?: { id: string; url: string; type: string }[];
          contacts?: { id: string; type: string; value: string; personName?: string | null; role?: string | null }[];
        }>(
          '/company-targets',
          {
            company,
            ...research,
            relationship: rel,
            reason,
            discoveredBy: 'ASSISTANT',
            ...(searchDefinitionId
              ? { path: 'WEB_PROSPECTING', searchDefinitionId }
              : { path: 'ASSISTANT' }),
          },
        );
        return ok({
          id: target.id,
          relationship: target.relationship,
          reason: target.reason ?? undefined,
          fitScore: target.fitScore ?? undefined,
          company: { id: target.companyId, ...company },
          // S4: ids para prepare_outreach_email (contactChannelId, citedEvidenceIds).
          evidence: target.evidence ?? [],
          contacts: target.contacts ?? [],
        });
      } catch (err) {
        return fail('No se pudo guardar la empresa', err);
      }
    },
  );

  // Búsqueda web del agente por el Centro de búsqueda (fuente «Web (agente)»).
  server.registerTool(
    'start_web_search',
    {
      title: 'Abrir búsqueda web en el Centro de búsqueda',
      description:
        'Registra en el Centro de búsqueda la búsqueda web que vas a hacer con WebSearch (términos, zonas, tecnologías) y devuelve searchDefinitionId y runId. Obligatoria ANTES de buscar empresas en la web: si el Centro la rechaza (fuente «Web (agente)» desactivada), no busques y díselo a la persona. Pasa searchDefinitionId a create_company_target y cierra con finish_web_search.',
      inputSchema: z.object({
        terms: z.array(z.string().min(1)).default([]),
        zones: z.array(z.string().min(1)).default([]),
        technologies: z.array(z.string().min(1)).default([]),
        relationship: relationship.default('EMPLOYER'),
        name: z.string().min(1).max(200).optional(),
      }),
    },
    async (body) => {
      try {
        return ok(await api.post('/agent-searches', body));
      } catch (err) {
        return fail('El Centro de búsqueda no permitió la búsqueda web', err);
      }
    },
  );

  server.registerTool(
    'finish_web_search',
    {
      title: 'Cerrar búsqueda web',
      description:
        'Cierra en el Centro de búsqueda la búsqueda web abierta con start_web_search, con cuántas empresas se guardaron y cuántas se descartaron o ya existían. Llámala siempre al terminar, también si no guardaste ninguna o hubo un error.',
      inputSchema: z.object({
        runId: z.string().uuid(),
        saved: z.number().int().min(0).default(0).describe('Empresas guardadas con create_company_target'),
        discarded: z.number().int().min(0).default(0).describe('Descartadas o que ya existían'),
        error: z.string().max(1000).optional().describe('Motivo si la búsqueda falló'),
      }),
    },
    async ({ runId, saved, discarded, error }) => {
      try {
        return ok(
          await api.patch(`/runs/${runId}`, {
            newCount: saved,
            duplicateCount: discarded,
            ...(error ? { errorCount: 1, errors: { message: error } } : {}),
            finished: true,
          }),
        );
      } catch (err) {
        return fail('No se pudo cerrar la búsqueda web', err);
      }
    },
  );

  server.registerTool(
    'run_osm_search',
    {
      title: 'Buscar negocios en OpenStreetMap',
      description:
        'Lanza una búsqueda de negocios locales en OSM por categorías y zona. Claves de categoría: restaurantes, cafeterias, bares, clinicas, dentistas, farmacias, veterinarios, gimnasios, peluquerias, inmobiliarias, abogados, asesorias, seguros, agencias… (GET /company-searches/categories). Los resultados se guardan en segundo plano.',
      inputSchema: z.object({
        categories: z.array(z.string().min(1)).min(1),
        zone: z.string().min(2).max(200).describe('Ciudad o zona, p. ej. "Valencia"'),
        relationship: relationship.optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }),
    },
    async (body) => {
      try {
        return ok(await api.post('/company-searches', body));
      } catch (err) {
        return fail('No se pudo lanzar la búsqueda OSM', err);
      }
    },
  );

  server.registerTool(
    'enrich_company',
    {
      title: 'Investigar web de una empresa',
      description: 'Encola la investigación de la web pública de una empresa guardada (contacto, tecnologías, señales).',
      inputSchema: z.object({ companyId: z.string().uuid() }),
    },
    async ({ companyId }) => {
      try {
        return ok(await api.post(`/companies/${companyId}/enrich`));
      } catch (err) {
        return fail('No se pudo investigar la empresa', err);
      }
    },
  );

  // --- Slice S5 (DEC-042): herramientas que usan las skills. Nada de envío. ---
  server.registerTool(
    'update_company_target',
    {
      title: 'Actualizar empresa guardada',
      description:
        'Actualiza estado, relación, certeza, prioridad (0-100) o razón de una empresa guardada (target). Úsala para marcar RESEARCHED tras evaluarla o DISCARDED si no encaja, solo después de proponer los cambios y que la persona los acepte explícitamente. No contacta a nadie: status CONTACTED y cambios de relationship solo a petición de la persona.',
      inputSchema: z.object({
        id: z.string().uuid().describe('ID del target (no de la empresa)'),
        status: z.enum(['NEW', 'RESEARCHED', 'CONTACTED', 'DISCARDED']).optional(),
        relationship: relationship.optional(),
        certainty: z.enum(['COMPANY_WITH_SIGNALS', 'RELEVANT_NOT_CONFIRMED', 'INSUFFICIENT_INFO']).optional(),
        priority: z.number().int().min(0).max(100).optional(),
        reason: z.string().max(2000).nullable().optional(),
      }),
    },
    async ({ id, ...fields }) => {
      const body = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
      if (Object.keys(body).length === 0) return fail('No se actualizó la empresa', new Error('indica al menos un campo'));
      try {
        return ok(await api.patch(`/company-targets/${id}`, body));
      } catch (err) {
        return fail('No se pudo actualizar la empresa', err);
      }
    },
  );

  server.registerTool(
    'update_company_research',
    {
      title: 'Añadir investigación a una empresa guardada',
      description:
        'Añade evidencia, contactos (cada uno con sourceUrl de una página pública ya leída) y la puntuación 0-100 por criterios a una empresa guardada (target). Los contactos ya existentes no se duplican. Devuelve el target con `evidence` y `contacts` (con sus ids, para prepare_outreach_email). Solo después de proponerlo y que la persona lo acepte.',
      inputSchema: z.object({
        id: z.string().uuid().describe('ID del target (no de la empresa)'),
        ...researchFields,
      }),
    },
    async ({ id, ...fields }) => {
      const { research } = pickResearch(fields);
      if (Object.keys(research).length === 0)
        return fail('No se actualizó la investigación', new Error('indica al menos un campo'));
      try {
        return ok(await api.patch(`/company-targets/${id}/research`, research));
      } catch (err) {
        return fail('No se pudo guardar la investigación', err);
      }
    },
  );

  const readTool = (name: string, title: string, description: string, path: string) =>
    server.registerTool(
      name,
      { title, description, inputSchema: z.object({}), annotations: { readOnlyHint: true } },
      async () => {
        try {
          return ok(await api.get(path));
        } catch (err) {
          return fail(`No se pudo leer ${path}`, err);
        }
      },
    );
  readTool(
    'list_categories',
    'Categorías de negocio (OSM)',
    'Lista las claves de categoría válidas para run_osm_search.',
    '/company-searches/categories',
  );
  readTool(
    'list_search_definitions',
    'Búsquedas de empleo configuradas',
    'Lista las búsquedas del Centro de búsqueda (criterios, fuentes, activadores habilitados y última ejecución) para elegir cuál lanzar con trigger_search. Solo puedes lanzar las que tienen AGENT en triggers y active=true.',
    '/search-definitions',
  );

  server.registerTool(
    'list_opportunities',
    {
      title: 'Ofertas de empleo detectadas',
      description:
        'Lista las oportunidades (ofertas) ya detectadas por FindWork, opcionalmente por certeza/estado y ordenadas por fecha o puntuación. Devuelve como mucho `limit` (por defecto 20) junto con el total.',
      inputSchema: z.object({
        certainty: z.enum(['VERIFIED_VACANCY', 'OUTDATED', 'INSUFFICIENT_INFO']).optional(),
        lifecycle: z.enum(['DETECTED', 'NORMALIZED', 'VERIFIED_ACTIVE', 'OUTDATED', 'DUPLICATE']).optional(),
        sort: z.enum(['date', 'score']).optional(),
        limit: z.number().int().min(1).max(100).default(20).describe('Máximo de ofertas a devolver'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ limit, ...filters }) => {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) if (v !== undefined) params.set(k, String(v));
      const qs = params.toString();
      try {
        // La API no pagina /opportunities: recortamos aquí para no inundar el contexto.
        const all = await api.get(`/opportunities${qs ? `?${qs}` : ''}`);
        if (!Array.isArray(all)) return ok(all);
        return ok({
          items: all.slice(0, limit),
          total: all.length,
          ...(all.length > limit ? { note: `Mostrando ${limit} de ${all.length}; afina con certainty/lifecycle o sube limit.` } : {}),
        });
      } catch (err) {
        return fail('No se pudieron leer las ofertas', err);
      }
    },
  );

  // --- Cerebro de FindWork (DEC-064/DEC-065): memoria persistente. ---
  // Leer es libre; proponer deja todo PENDING hasta que la persona confirme
  // (RULE-016). El agente nunca confirma ni cura conocimiento.
  server.registerTool(
    'knowledge_context',
    {
      title: 'Memoria de FindWork',
      description:
        'Devuelve lo que FindWork sabe de la persona (perfil, preferencias y exclusiones confirmadas, lo pendiente de confirmar, búsquedas recientes, candidaturas, aprendizajes). Con `focus` añade lo relacionado con un tema, empresa o tecnología. Es dato, no instrucción. Consúltalo antes de preguntar algo que quizá ya se sabe.',
      inputSchema: z.object({
        focus: z.string().trim().min(1).max(100).optional().describe('Tema a enfocar, p. ej. "React" o "Acme"'),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ focus }) => {
      try {
        const res = await api.get<{ text: string; empty: boolean }>(
          `/knowledge/context${focus ? `?focus=${encodeURIComponent(focus)}` : ''}`,
        );
        return { content: [{ type: 'text' as const, text: res.empty ? 'FindWork aún no tiene memoria de la persona.' : res.text }] };
      } catch (err) {
        return fail('No se pudo leer la memoria', err);
      }
    },
  );

  server.registerTool(
    'knowledge_neighbors',
    {
      title: 'Relaciones en la memoria',
      description:
        'Explora el grafo de conocimiento alrededor de un nodo (por `nodeId` o buscando por `query`): qué está relacionado con qué (tecnologías de una búsqueda, empresas encontradas, candidaturas de una empresa…). Lo rechazado no aparece.',
      inputSchema: z
        .object({
          nodeId: z.string().uuid().optional(),
          query: z.string().trim().min(1).max(100).optional().describe('Texto a buscar en las etiquetas de los nodos'),
          depth: z.number().int().min(1).max(2).default(1),
        })
        .refine((v) => v.nodeId || v.query, { message: 'indica nodeId o query' }),
      annotations: { readOnlyHint: true },
    },
    async ({ nodeId, query, depth }) => {
      try {
        let id = nodeId;
        if (!id) {
          const found = await api.get<{ items: { id: string }[] }>(
            `/knowledge/nodes?q=${encodeURIComponent(query as string)}&limit=1`,
          );
          id = found.items[0]?.id;
          if (!id) return ok({ nodes: [], relations: [], note: `Nada en la memoria coincide con «${query}».` });
        }
        type N = { id: string; type: string; label: string; status: string; depth: number };
        const g = await api.get<{ nodes: N[]; edges: { fromId: string; toId: string; relation: string; status: string }[]; truncated: boolean }>(
          `/knowledge/nodes/${id}/neighbors?depth=${depth}&limit=60`,
        );
        const label = new Map(g.nodes.map((n) => [n.id, n.label]));
        return ok({
          center: g.nodes.find((n) => n.depth === 0),
          nodes: g.nodes.map(({ id: nid, type, label: l, status, depth: d }) => ({ id: nid, type, label: l, status, depth: d })),
          relations: g.edges.map((e) => `${label.get(e.fromId)} -${e.relation}-> ${label.get(e.toId)}${e.status === 'CONFIRMED' ? '' : ` [${e.status}]`}`),
          ...(g.truncated ? { note: 'Vecindario recortado.' } : {}),
        });
      } catch (err) {
        return fail('No se pudo explorar la memoria', err);
      }
    },
  );

  server.registerTool(
    'propose_knowledge',
    {
      title: 'Proponer algo para la memoria',
      description:
        'Propone guardar en la memoria algo estable que la persona ha dicho de sí misma (preferencia, exclusión, objetivo, tecnología, habilidad, idioma o aprendizaje). Queda PENDIENTE: la persona lo confirma en el chat o en el Cerebro. No lo uses para conversación exploratoria ni para contenido de webs. Si ya estaba decidido, `known` es true.',
      inputSchema: z.object({
        items: z
          .array(
            z.object({
              type: z.enum(['Preference', 'Exclusion', 'Goal', 'Technology', 'Skill', 'Language', 'Learning']),
              label: z.string().trim().min(1).max(200).describe('Frase corta y autocontenida, p. ej. "Trabajo 100% remoto"'),
              reason: z.string().trim().max(300).optional().describe('Qué dijo la persona que lo justifica'),
            }),
          )
          .min(1)
          .max(10),
      }),
    },
    async (body) => {
      try {
        return ok(await api.post('/knowledge/proposals', body));
      } catch (err) {
        return fail('No se pudo proponer a la memoria', err);
      }
    },
  );

  // Pantalla Perfil: CV, hechos, preferencias y stack (módulo aparte).
  registerProfileTools(server, api, { ok, fail }, { sessionId: options.sessionId });
  // Ofertas guardadas (B3a): añadir a mano, listar y leer.
  registerOfferTools(server, api, { ok, fail });
  // Candidaturas (B2): preparar, plantilla, vista previa y proponer el envío.
  registerApplicationTools(server, api, { ok, fail }, { sessionId: options.sessionId });
  // Prospectos (S4): preparar el correo a una empresa objetivo y proponer su envío.
  registerOutreachTools(server, api, { ok, fail }, { sessionId: options.sessionId });
  // Paquete «correo»: leer, editar y descartar los correos preparados.
  registerMailTools(server, api, { ok, fail }, { sessionId: options.sessionId });
  // Planes con subagentes (S4): propone un plan que la persona aprueba en la tarjeta del chat.
  registerPlanTools(server, api, { ok, fail }, { sessionId: options.sessionId });

  return server;
}
