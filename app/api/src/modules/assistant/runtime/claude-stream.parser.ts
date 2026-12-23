import { maskPhones } from '../../market/phone-mask.js';
import { bareToolName } from './mcp-tool-name.js';

// Traduce las líneas de `claude -p --output-format stream-json --verbose
// --include-partial-messages` a eventos normalizados para el SSE del chat.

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
  | { type: 'knowledge'; items: AssistantKnowledgeCard[] }
  | { type: 'block'; kind: string; data: Record<string, unknown> }
  | { type: 'done'; claudeSessionId?: string; usage?: AssistantUsage; model?: string }
  | { type: 'error'; message: string };

const SUMMARY_MAX = 300;

// En una propuesta el resumen es lo que se confirma: entero, salvo que sea absurdo.
const PROPOSAL_SUMMARY_MAX = 4000;

const clip = (s: string, max = SUMMARY_MAX) => (s.length > max ? `${s.slice(0, max)}…` : s);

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
  // Planes con subagentes: la tarjeta del plan (la persona aprueba o rechaza ahí).
  propose_plan: 'plan',
  // Cancelar un plan: la persona lo confirma en la tarjeta.
  propose_cancel_plan: 'proposal',
  // Tasas: registrar o corregir la de un día.
  propose_rate: 'proposal',
  // Productos: crear uno o cambiarlo.
  propose_product: 'proposal',
  propose_product_update: 'proposal',
  // Competencias, ofertas y emparejar.
  propose_competitor: 'proposal',
  update_competitor: 'proposal',
  propose_offer: 'proposal',
  propose_match: 'proposal',
  // Recogida: leer un canal ahora.
  trigger_collection: 'proposal',
  // Recetas: activar una probada y seguir una web nueva.
  propose_recipe_activation: 'proposal',
  propose_web_channel: 'proposal',
  // TioDomin: leer la tienda ahora.
  trigger_store_sync: 'proposal',
  // Estudio: guardar un informe.
  save_market_report: 'proposal',
  // Corregir, archivar y recuperar.
  propose_offer_update: 'proposal',
  propose_channel_update: 'proposal',
  propose_match_rejection: 'proposal',
  propose_knowledge_update: 'proposal',
  propose_archive_competitor: 'proposal',
  propose_archive_product: 'proposal',
  propose_archive_offer: 'proposal',
  propose_archive_channel: 'proposal',
  // Agentes programados: crear uno.
  propose_scheduled_agent: 'proposal',
  // Fichas que se consultan: tarjetas de datos, sin nada que confirmar.
  get_competitor: 'competitor',
  get_product: 'product',
  get_price_history: 'price-change',
};

const UUID = /^[0-9a-f-]{36}$/i;
const PROPOSAL_STATUSES = new Set(['PENDING', 'CONFIRMED', 'REJECTED', 'EXPIRED', 'FAILED']);
const PLAN_STATUSES = new Set(['PROPOSED', 'APPROVED', 'RUNNING', 'DONE', 'REJECTED', 'FAILED', 'EXPIRED', 'CANCELLED', 'NEEDS_ATTENTION']);

const MAX_LIST = 20;
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null);
/** Texto que escribió otro: recortado y sin teléfonos. */
const label = (v: unknown, field?: 'reference'): string | null => {
  const s = str(v);
  return s ? clip(maskPhones(s, field)) : null;
};
/** Un enlace de contacto (wa.me, tel:) no sale: al quitarle el teléfono vuelve distinto. */
const publicUrl = (v: unknown): string | null => {
  const s = str(v);
  return s && /^https?:\/\//i.test(s) && s.length <= 500 && maskPhones(s) === s ? s : null;
};
const labels = (v: unknown): string[] => (Array.isArray(v) ? v.slice(0, MAX_LIST).flatMap((x) => label(x) ?? []) : []);
const plain = (v: unknown): string | null => {
  const s = str(v);
  return s && s.length <= 40 ? s : null;
};

// Fichas de mercado (app/web/src/components/assistant/cards/market-blocks.ts las vuelve a
// validar). Campo a campo: nada de contactos ni vendedores aunque la tool los devolviera.
function marketBlock(kind: string, o: Json): AssistantBlock | null {
  if (kind === 'price-change') {
    const offer = obj(o.offer);
    const id = str(offer?.id);
    const title = label(offer?.title);
    if (!offer || !id || !UUID.test(id) || !title || !Array.isArray(o.prices) || o.prices.length === 0) return null;
    const competitor = label(obj(offer.competitor)?.name);
    return {
      kind,
      data: {
        offer: {
          id,
          title,
          competitor: competitor ? { name: competitor } : null,
          channel: label(offer.channel),
          confidence: plain(offer.confidence),
          available: offer.available === true,
          lastSeenAt: plain(offer.lastSeenAt),
        },
        total: num(o.total),
        // El vigente y el anterior: van del más antiguo al más nuevo.
        prices: o.prices.slice(-2).map((p) => {
          const x = obj(p);
          return { date: plain(x?.date), amount: plain(x?.amount), currency: plain(x?.currency), amountUsd: plain(x?.amountUsd) };
        }),
      },
    };
  }
  const id = str(o.id);
  const name = label(o.name);
  if (!id || !UUID.test(id) || !name) return null;
  if (kind === 'competitor') {
    return {
      kind,
      data: {
        id,
        name,
        website: publicUrl(o.website),
        province: label(o.province),
        sells: labels(o.sells),
        brands: labels(o.brands),
        offers: num(o.offers),
        health: plain(o.health),
        lastReadAt: plain(o.lastReadAt),
        archived: o.archived === true,
      },
    };
  }
  const m = obj(o.model);
  return {
    kind,
    data: {
      id,
      name,
      sku: label(o.sku, 'reference'),
      stock: plain(o.stock),
      archived: o.archived === true,
      model: m && { brand: label(m.brand), model: label(m.model, 'reference'), type: label(m.type), category: label(m.category), comparable: label(m.comparable) },
    },
  };
}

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
  if (kind === 'proposal') {
    const id = str(o.id);
    const summary = str(o.summary);
    const status = str(o.status);
    const risk = str(o.risk);
    if (!id || !UUID.test(id) || !summary || !status || !PROPOSAL_STATUSES.has(status) || (risk !== 'write' && risk !== 'destructive')) return null;
    return {
      kind,
      data: { id, tool: str(o.tool) ?? name, summary: clip(summary, PROPOSAL_SUMMARY_MAX), risk, status, expiresAt: str(o.expiresAt) ?? null, error: str(o.error) ?? null },
    };
  }
  return marketBlock(kind, o);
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
            const name = bareToolName(str(block.name) ?? '');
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
