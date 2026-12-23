// Llamadas del navegador a los proxies del chat (adjuntos y respuesta en SSE).
import { errorBodyMessage } from "@/lib/api/api-errors";
import { createSseParser, type AssistantEvent, type ProposalView } from "@/lib/api/assistant-types";

// Sube los archivos a la conversación; devuelve sus ids en el mismo orden.
export async function uploadAttachments(sessionId: string, files: File[]) {
  const ids: string[] = [];
  for (const file of files) {
    const body = new FormData();
    body.set("file", file);
    const res = await fetch(`/api/assistant/sessions/${sessionId}/attachments`, { method: "POST", body });
    const data = (await res.json().catch(() => null)) as { id?: string; message?: unknown } | null;
    if (!res.ok || !data?.id) {
      throw new Error(typeof data?.message === "string" ? data.message : `error ${res.status}`);
    }
    ids.push(data.id);
  }
  return ids;
}

export type StreamResult = { ok: true } | { ok: false; status: number; message?: string };

/** Envía un mensaje y entrega los eventos según llegan. */
export async function streamMessage(
  sessionId: string,
  body: { content: string; model?: string; attachmentIds?: string[] },
  signal: AbortSignal,
  onEvents: (events: AssistantEvent[]) => void,
): Promise<StreamResult> {
  const res = await fetch(`/api/assistant/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const error = (await res.json().catch(() => null)) as { message?: unknown } | null;
    return { ok: false, status: res.status, message: typeof error?.message === "string" ? error.message : undefined };
  }
  const parse = createSseParser();
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return { ok: true };
    const events = parse(value);
    if (events.length) onEvents(events);
  }
}

/** `status` 0: no hubo respuesta. */
export type FetchResult<T> = { data: T; error: null } | { data: null; error: string; status: number };

const NO_ANSWER = "No se pudo conectar con Chismoso. Prueba otra vez en un momento.";

async function getJson<T>(url: string, signal?: AbortSignal): Promise<FetchResult<T>> {
  try {
    const res = await fetch(url, { cache: "no-store", signal });
    const body: unknown = await res.json().catch(() => null);
    if (res.ok && body !== null) return { data: body as T, error: null };
    return { data: null, error: errorBodyMessage(body) ?? NO_ANSWER, status: res.status };
  } catch {
    return { data: null, error: NO_ANSWER, status: 0 };
  }
}

// Van por un route handler y no por una server action: se repiten solas cada pocos
// segundos, y una acción sin sesión sacaría a la persona de lo que está escribiendo.
export const fetchProposal = (id: string, signal?: AbortSignal) =>
  getJson<ProposalView>(`/api/assistant/proposals/${encodeURIComponent(id)}`, signal);

export const fetchPendingProposals = (signal?: AbortSignal) => getJson<ProposalView[]>("/api/assistant/proposals", signal);
