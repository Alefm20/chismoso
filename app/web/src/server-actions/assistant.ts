"use server";

import { revalidatePath } from "next/cache";
import { getApi, unwrap } from "@/lib/api/client";
import type { paths } from "@/lib/api/schema";
import type {
  AssistantSession,
  AssistantScopes,
  AssistantSessionSummary,
  AssistantStatus,
  AssistantSuggestions,
} from "@/lib/api/assistant-types";
import type { ActionResult } from "@/lib/api/api-errors";
import type { ProposalView } from "@/lib/api/assistant-types";
import { attempt } from "./result";

export async function getAssistantStatus() {
  return attempt(async () =>
    unwrap<AssistantStatus>(await (await getApi()).GET("/assistant/status")),
  );
}

export async function listAssistantSessions() {
  return attempt(async () =>
    unwrap<AssistantSessionSummary[]>(await (await getApi()).GET("/assistant/sessions")),
  );
}

export async function getAssistantSession(id: string) {
  return attempt(async () =>
    unwrap<AssistantSession>(
      await (await getApi()).GET("/assistant/sessions/{id}", { params: { path: { id } } }),
    ),
  );
}

// Ámbitos (qué puede hacer el chat en cada pantalla) y modelos elegibles.
export async function getAssistantScopes() {
  return attempt(async () =>
    unwrap<AssistantScopes>(await (await getApi()).GET("/assistant/scopes")),
  );
}

// Tarjetas del chat vacío de una pantalla (dinámicas en `all` y `summary`).
type SuggestionScope = NonNullable<
  NonNullable<paths["/assistant/suggestions"]["get"]["parameters"]["query"]>["scope"]
>;

export async function getAssistantSuggestions(scope: string) {
  return attempt(async () =>
    unwrap<AssistantSuggestions>(
      await (await getApi()).GET("/assistant/suggestions", { params: { query: { scope: scope as SuggestionScope } } }),
    ),
  );
}

// Chat en blanco: sin contexto; la API la titula con el primer mensaje. El
// ámbito (pantalla) y el modelo quedan fijados en la conversación.
export async function createAssistantSession(opts?: {
  scope?: string;
  model?: string | null;
}) {
  return attempt(async () =>
    unwrap<AssistantSession>(
      await (await getApi()).POST("/assistant/sessions", {
        body: {
          scope: (opts?.scope ?? "all") as "all",
          ...(opts?.model ? { model: opts.model as "claude-sonnet-5-5" } : {}),
        },
      }),
    ),
  );
}

// Propuestas del asistente: confirma quien tiene ia.aprobar y el permiso de la acción;
// rechaza también quien la pidió. Confirmar ejecuta la acción en la API con la clave web (el agente no
// puede). Tras confirmar se revalida el Centro del agente, donde se ven los cambios.
export async function confirmProposal(
  id: string,
): Promise<ActionResult<ProposalView>> {
  const result = await attempt(async () =>
    unwrap<ProposalView>(
      await (await getApi()).POST("/assistant/proposals/{id}/confirm", {
        params: { path: { id } },
      }),
    ),
  );
  if (result.error === null) revalidatePath("/agent");
  return result;
}

export async function rejectProposal(
  id: string,
): Promise<ActionResult<ProposalView>> {
  return attempt(async () =>
    unwrap<ProposalView>(
      await (await getApi()).POST("/assistant/proposals/{id}/reject", {
        params: { path: { id } },
      }),
    ),
  );
}

export async function deleteAssistantSession(
  id: string,
): Promise<{ error: string | null }> {
  const res = await (await getApi()).DELETE("/assistant/sessions/{id}", {
    params: { path: { id } },
  });
  if (res.response.ok || res.response.status === 404) return { error: null };
  if (res.response.status === 409)
    return {
      error: "La conversación está en marcha; detenla antes de borrarla.",
    };
  return { error: res.response.statusText || "No se pudo borrar" };
}

export async function cancelAssistantRun(
  id: string,
): Promise<{ error: string | null }> {
  const res = await (await getApi()).DELETE("/assistant/sessions/{id}/run", {
    params: { path: { id } },
  });
  // 404: ya no había nada en marcha; para la persona es lo mismo.
  if (res.response.ok || res.response.status === 404) return { error: null };
  return { error: res.response.statusText || "No se pudo detener" };
}
