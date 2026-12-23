// Funciones puras del chat: mensajes guardados y eventos SSE → lo que se pinta.
import type {
  AssistantBlock,
  AssistantCompanyCard,
  AssistantEvent,
  AssistantKnowledgeCard,
  AssistantMessage,
  AssistantUsage,
} from "@/lib/api/assistant-types";

// Modelo y uso de una respuesta (se muestran bajo el mensaje).
export interface ChatMeta {
  model?: string;
  usage?: AssistantUsage;
}

export type ChatItem =
  | { kind: "user"; id: string; content: string; attachments?: string[] }
  | { kind: "assistant"; id: string; content: string; meta?: ChatMeta }
  | { kind: "tool"; id: string; name: string; done: boolean; isError: boolean }
  | { kind: "companies"; id: string; companies: AssistantCompanyCard[] }
  | { kind: "knowledge"; id: string; items: AssistantKnowledgeCard[] }
  | { kind: "block"; id: string; block: AssistantBlock }
  | { kind: "system"; id: string; content: string };

let seq = 0;
export const uid = () => `local-${Date.now()}-${seq++}`;

export function itemsFromMessages(messages: AssistantMessage[]): ChatItem[] {
  const items: ChatItem[] = [];
  for (const m of messages) {
    if (m.role === "USER")
      items.push({
        kind: "user",
        id: m.id,
        content: m.content,
        ...(m.data?.attachments?.length ? { attachments: m.data.attachments.map((a) => a.name) } : {}),
      });
    else if (m.role === "TOOL")
      items.push({
        kind: "tool",
        id: m.id,
        name: m.toolName ?? "herramienta",
        done: true,
        isError: Boolean(m.data?.isError),
      });
    else if (m.role === "SYSTEM")
      items.push({ kind: "system", id: m.id, content: m.content });
    else {
      if (m.content) {
        const meta: ChatMeta | undefined =
          m.data?.usage || m.data?.model
            ? { model: m.data.model, usage: m.data.usage }
            : undefined;
        items.push({
          kind: "assistant",
          id: m.id,
          content: m.content,
          ...(meta ? { meta } : {}),
        });
      }
      if (m.data?.companies?.length)
        items.push({
          kind: "companies",
          id: `${m.id}-c`,
          companies: m.data.companies,
        });
      if (m.data?.knowledge?.length)
        items.push({
          kind: "knowledge",
          id: `${m.id}-k`,
          items: m.data.knowledge,
        });
      (m.data?.blocks ?? []).forEach((block, n) =>
        items.push({ kind: "block", id: `${m.id}-b${n}`, block }),
      );
    }
  }
  return items;
}

// Aplica un evento SSE a la lista de mensajes (función pura, testeable).
export function applyEvent(
  items: ChatItem[],
  event: AssistantEvent,
): ChatItem[] {
  switch (event.type) {
    case "text": {
      const last = items.at(-1);
      if (last?.kind === "assistant") {
        return [
          ...items.slice(0, -1),
          { ...last, content: last.content + event.delta },
        ];
      }
      return [...items, { kind: "assistant", id: uid(), content: event.delta }];
    }
    case "tool_use":
      return [
        ...items,
        {
          kind: "tool",
          id: event.id,
          name: event.name,
          done: false,
          isError: false,
        },
      ];
    case "tool_result":
      return items.map((i) =>
        i.kind === "tool" && i.id === event.id
          ? { ...i, done: true, isError: event.isError }
          : i,
      );
    case "companies":
      return [
        ...items,
        { kind: "companies", id: uid(), companies: event.companies },
      ];
    case "knowledge":
      return [...items, { kind: "knowledge", id: uid(), items: event.items }];
    case "block":
      return [
        ...items,
        {
          kind: "block",
          id: uid(),
          block: { kind: event.kind, data: event.data },
        },
      ];
    case "done": {
      // El uso y el modelo del turno cuelgan de la última respuesta de texto.
      if (!event.usage && !event.model) return items;
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i];
        if (item.kind === "user") break;
        if (item.kind === "assistant") {
          const next = items.slice();
          next[i] = {
            ...item,
            meta: { model: event.model, usage: event.usage },
          };
          return next;
        }
      }
      return items;
    }
    case "error":
      return [...items, { kind: "system", id: uid(), content: event.message }];
    default:
      return items;
  }
}

export function httpErrorMessage(status: number, fallback?: string) {
  if (status === 409)
    return "El asistente ya está trabajando en otra petición. Espera a que termine o detenla.";
  if (status === 503)
    return "El asistente está deshabilitado en la API (ASSISTANT_ENABLED=false).";
  if (status === 502) return "La API de FindWork no responde. ¿Está arrancada?";
  return fallback || `Error ${status}`;
}

// Cambios que hacen las tarjetas sobre un mensaje ya pintado.
export function withCompanyAdded(items: ChatItem[], itemId: string, index: number, ids: { companyId: string; targetId: string }): ChatItem[] {
  return items.map((i) =>
    i.kind === "companies" && i.id === itemId
      ? { ...i, companies: i.companies.map((c, n) => (n === index ? { ...c, ...ids, created: true } : c)) }
      : i,
  );
}

export function withKnowledgeStatus(items: ChatItem[], itemId: string, index: number, status: string): ChatItem[] {
  return items.map((i) =>
    i.kind === "knowledge" && i.id === itemId
      ? { ...i, items: i.items.map((k, n) => (n === index ? { ...k, status, known: true } : k)) }
      : i,
  );
}

export function withBlockPatch(items: ChatItem[], itemId: string, patch: Record<string, unknown>): ChatItem[] {
  return items.map((i) =>
    i.kind === "block" && i.id === itemId ? { ...i, block: { ...i.block, data: { ...i.block.data, ...patch } } } : i,
  );
}
