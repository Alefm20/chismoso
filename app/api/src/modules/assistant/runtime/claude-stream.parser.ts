// Traduce las líneas de `claude -p --output-format stream-json --verbose
// --include-partial-messages` a eventos normalizados para el SSE del chat.

export interface AssistantCompanyCard {
  name: string;
  website?: string;
  city?: string;
  country?: string;
  industry?: string;
  reason?: string;
  relationship?: string;
  companyId?: string;
  targetId?: string;
  created: boolean;
}

// S7 · Propuesta a la memoria (propose_knowledge): la persona la confirma o
// la descarta desde el chat. Solo ids y textos que devolvió la API.
export interface AssistantKnowledgeCard {
  id: string;
  type: string;
  label: string;
  status: string;
  known: boolean;
}

// Uso de un turno (evento `result` de `claude -p`): tokens, coste y modelo.
export interface AssistantUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  costUsd: number | null;
  models: string[];
}

// Bloque rico del chat (tarjeta, vista previa…). `kind` lo pinta un componente
// registrado en la web; `data` solo lleva campos validados aquí.
export interface AssistantBlock {
  kind: string;
  data: Record<string, unknown>;
}

export type AssistantEvent =
  | { type: 'session'; claudeSessionId: string }
  | { type: 'text'; delta: string }
  | { type: 'tool_use'; id: string; name: string; summary: string }
  | { type: 'tool_result'; id: string; name: string; isError: boolean; summary: string }
  | { type: 'companies'; companies: AssistantCompanyCard[] }
  | { type: 'knowledge'; items: AssistantKnowledgeCard[] }
  | { type: 'block'; kind: string; data: Record<string, unknown> }
  | { type: 'done'; claudeSessionId?: string; usage?: AssistantUsage; model?: string }
  | { type: 'error'; message: string };

const SUMMARY_MAX = 300;
const MCP_PREFIX = /^mcp__findwork__/;

const clip = (s: string) => (s.length > SUMMARY_MAX ? `${s.slice(0, SUMMARY_MAX)}…` : s);

type Json = Record<string, unknown>;

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === 'object' && (c as Json).type === 'text' ? (typeof (c as Json).text === 'string' ? ((c as Json).text as string) : '') : ''))
      .join('');
  }
  return '';
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
}

function usageFrom(msg: Json): AssistantUsage | undefined {
  const u = msg.usage;
  if (!u || typeof u !== 'object') return undefined;
  const usage = u as Json;
  const models = msg.modelUsage && typeof msg.modelUsage === 'object' ? Object.keys(msg.modelUsage as Json) : [];
  return {
    inputTokens: num(usage.input_tokens),
    outputTokens: num(usage.output_tokens),
    cacheReadTokens: num(usage.cache_read_input_tokens),
    cacheCreationTokens: num(usage.cache_creation_input_tokens),
    costUsd: typeof msg.total_cost_usd === 'number' ? msg.total_cost_usd : null,
    models,
  };
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v : undefined;
}

function cardFrom(c: Json, created: boolean, ids: { companyId?: string; targetId?: string } = {}): AssistantCompanyCard | null {
  const name = str(c.name);
  if (!name) return null;
  const card: AssistantCompanyCard = { name, created };
  for (const k of ['website', 'city', 'country', 'industry', 'reason', 'relationship'] as const) {
    const v = str(c[k]);
    if (v) card[k] = v;
  }
  // La web acaba en un href del dashboard: solo http/https.
  if (card.website && !/^https?:\/\//i.test(card.website)) delete card.website;
  if (ids.companyId) card.companyId = ids.companyId;
  if (ids.targetId) card.targetId = ids.targetId;
  return card;
}

function companiesFromTool(name: string, text: string): AssistantCompanyCard[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const obj = parsed as Json;
  if (name === 'propose_companies' && Array.isArray(obj.companies)) {
    return obj.companies
      .map((c) => (c && typeof c === 'object' ? cardFrom(c as Json, false) : null))
      .filter((c): c is AssistantCompanyCard => c !== null);
  }
  if (name === 'create_company_target' && obj.company && typeof obj.company === 'object') {
    const company = obj.company as Json;
    const card = cardFrom({ ...company, reason: obj.reason, relationship: obj.relationship }, true, {
      companyId: str(company.id),
      targetId: str(obj.id),
    });
    return card ? [card] : [];
  }
  return [];
}

function knowledgeFromTool(name: string, text: string): AssistantKnowledgeCard[] {
  if (name !== 'propose_knowledge') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const items = (parsed as Json | null)?.items;
  if (!Array.isArray(items)) return [];
  return items
    .map((i): AssistantKnowledgeCard | null => {
      if (!i || typeof i !== 'object') return null;
      const o = i as Json;
      const id = str(o.id);
      const label = str(o.label);
      if (!id || !/^[0-9a-f-]{36}$/i.test(id) || !label) return null;
      return { id, type: str(o.type) ?? 'Preference', label, status: str(o.status) ?? 'PENDING', known: o.known === true };
    })
    .filter((c): c is AssistantKnowledgeCard => c !== null);
}

// Tools cuyo resultado se enseña como bloque: nombre de la tool → tipo de bloque.
const BLOCK_TOOLS: Record<string, string> = {
  propose_review_fact: 'proposal',
  propose_delete_fact: 'proposal',
  propose_delete_resume: 'proposal',
  propose_resume_version: 'resume-preview',
  // Envío de correo: la tarjeta lleva el correo exacto y se confirma desde el propio chat.
  propose_outreach_send: 'proposal',
  propose_application_send: 'proposal',
  // Paquete correo: descartar un borrador (la persona lo confirma en la tarjeta).
  propose_discard_email_draft: 'proposal',
  // Planes con subagentes: la tarjeta del plan (la persona aprueba o rechaza ahí).
  propose_plan: 'plan',
};

// El resumen de un envío ES el correo que se aprueba: nunca se recorta. Si no cabe, no hay
// tarjeta en el chat (queda en Acciones del asistente) antes que confirmar un texto incompleto.
const FULL_SUMMARY_TOOLS = new Set(['propose_outreach_send', 'propose_application_send']);
const EMAIL_SUMMARY_MAX = 24_000;

const UUID = /^[0-9a-f-]{36}$/i;
const PROPOSAL_STATUSES = new Set(['PENDING', 'CONFIRMED', 'REJECTED', 'EXPIRED', 'FAILED']);
const PLAN_STATUSES = new Set(['PROPOSED', 'APPROVED', 'RUNNING', 'DONE', 'REJECTED', 'FAILED', 'EXPIRED', 'CANCELLED', 'NEEDS_ATTENTION']);

// Solo pasan los campos esperados y con forma válida: el resultado de una tool
// es dato y acaba pintado en el dashboard.
function blockFromTool(name: string, text: string): AssistantBlock | null {
  const kind = BLOCK_TOOLS[name];
  if (!kind) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const o = parsed && typeof parsed === 'object' ? (parsed as Json) : null;
  if (!o) return null;
  if (kind === 'plan') {
    const planId = str(o.id);
    const hash = str(o.hash);
    const title = str(o.title);
    const status = str(o.status);
    if (!planId || !UUID.test(planId) || !hash || !/^[0-9a-f]{64}$/i.test(hash) || !title || !status || !PLAN_STATUSES.has(status)) return null;
    return { kind, data: { planId, hash, title: clip(title), status } };
  }
  if (kind === 'proposal' || kind === 'resume-preview') {
    const id = str(o.id);
    const summary = str(o.summary);
    const status = str(o.status);
    const risk = str(o.risk);
    if (!id || !UUID.test(id) || !summary || !status || !PROPOSAL_STATUSES.has(status) || (risk !== 'write' && risk !== 'destructive')) return null;
    const full = FULL_SUMMARY_TOOLS.has(name);
    if (full && summary.length > EMAIL_SUMMARY_MAX) return null;
    return {
      kind,
      data: { id, tool: str(o.tool) ?? name, summary: full ? summary : clip(summary), risk, status, expiresAt: str(o.expiresAt) ?? null, error: str(o.error) ?? null },
    };
  }
  return null;
}

const HTTP_URL = /^https?:\/\//i;

// URLs de resultados de WebSearch: solo del campo estructurado
// `tool_use_result.results[].content[].url` del mensaje `user` (el texto del
// tool_result no se lee: podría contener URLs dictadas por una página).
function searchResultUrls(structured: unknown): string[] {
  const urls: string[] = [];
  const results = (structured as Json | undefined)?.results;
  if (!Array.isArray(results)) return urls;
  for (const r of results) {
    const content = r && typeof r === 'object' ? (r as Json).content : undefined;
    if (!Array.isArray(content)) continue;
    for (const c of content) {
      const url = str((c as Json | null)?.url);
      if (url && HTTP_URL.test(url)) urls.push(url);
    }
  }
  return urls;
}

// WebFetch que acabó en redirección (otro host): Claude Code lo indica en el
// texto («REDIRECT DETECTED») o con `tool_use_result.code` 3xx. No cuenta.
function isRedirect(text: string, structured: unknown): boolean {
  const code = (structured as Json | undefined)?.code;
  return /REDIRECT DETECTED|redirects to a different host/i.test(text) || (typeof code === 'number' && code >= 300 && code < 400);
}

export class ClaudeStreamParser {
  /** Páginas que el agente leyó con WebFetch (con éxito y sin redirección). */
  get fetchedUrls(): string[] {
    return [...this.fetched];
  }
  /** URLs que aparecieron como resultado de WebSearch (no leídas). */
  get searchUrls(): string[] {
    return [...this.searched];
  }
  private readonly fetched = new Set<string>();
  private readonly searched = new Set<string>();
  private readonly fetchUrls = new Map<string, string>();
  /** Texto acumulado de la respuesta del asistente. */
  text = '';
  claudeSessionId?: string;
  private partialSinceLastMessage = false;
  private readonly toolNames = new Map<string, string>();

  push(rawLine: string): AssistantEvent[] {
    const trimmed = rawLine.trim();
    if (!trimmed) return [];
    let msg: Json;
    try {
      msg = JSON.parse(trimmed) as Json;
    } catch {
      return [];
    }
    const events: AssistantEvent[] = [];

    switch (msg.type) {
      case 'system': {
        const sid = str(msg.session_id);
        if (msg.subtype === 'init' && sid) {
          this.claudeSessionId = sid;
          events.push({ type: 'session', claudeSessionId: sid });
        }
        break;
      }
      case 'stream_event': {
        const ev = msg.event as Json | undefined;
        const delta = ev?.delta as Json | undefined;
        if (ev?.type === 'content_block_delta' && delta?.type === 'text_delta' && typeof delta.text === 'string') {
          this.partialSinceLastMessage = true;
          this.text += delta.text;
          events.push({ type: 'text', delta: delta.text });
        }
        break;
      }
      case 'assistant': {
        const content = ((msg.message as Json | undefined)?.content as Json[] | undefined) ?? [];
        for (const block of content) {
          if (block.type === 'text' && typeof block.text === 'string' && !this.partialSinceLastMessage) {
            this.text += block.text;
            events.push({ type: 'text', delta: block.text });
          } else if (block.type === 'tool_use') {
            const id = (str(block.id) ?? '');
            const name = (str(block.name) ?? '').replace(MCP_PREFIX, '');
            this.toolNames.set(id, name);
            const url = name === 'WebFetch' ? str((block.input as Json | undefined)?.url) : undefined;
            if (url && HTTP_URL.test(url)) this.fetchUrls.set(id, url);
            events.push({ type: 'tool_use', id, name, summary: clip(JSON.stringify(block.input ?? {})) });
          }
        }
        this.partialSinceLastMessage = false;
        break;
      }
      case 'user': {
        const content = ((msg.message as Json | undefined)?.content as Json[] | undefined) ?? [];
        if (!Array.isArray(content)) break;
        for (const block of content) {
          if (block.type !== 'tool_result') continue;
          const id = (str(block.tool_use_id) ?? '');
          const name = this.toolNames.get(id) ?? 'desconocida';
          const text = resultText(block.content);
          const isError = block.is_error === true;
          events.push({ type: 'tool_result', id, name, isError, summary: clip(text) });
          if (!isError) {
            const fetched = this.fetchUrls.get(id);
            if (name === 'WebFetch' && fetched && !isRedirect(text, msg.tool_use_result)) this.fetched.add(fetched);
            if (name === 'WebSearch') for (const u of searchResultUrls(msg.tool_use_result)) this.searched.add(u);
            const companies = companiesFromTool(name, text);
            if (companies.length) events.push({ type: 'companies', companies });
            const knowledge = knowledgeFromTool(name, text);
            if (knowledge.length) events.push({ type: 'knowledge', items: knowledge });
            const block = blockFromTool(name, text);
            if (block) events.push({ type: 'block', ...block });
          }
        }
        break;
      }
      case 'result': {
        const sid = str(msg.session_id);
        if (sid) this.claudeSessionId = sid;
        if (msg.is_error === true) {
          events.push({ type: 'error', message: `Claude terminó con error (${str(msg.subtype) ?? 'desconocido'})` });
        } else {
          events.push({ type: 'done', claudeSessionId: sid, usage: usageFrom(msg) });
        }
        break;
      }
    }
    return events;
  }
}
