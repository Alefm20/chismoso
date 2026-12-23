"use server";

import { revalidatePath } from "next/cache";
import { api, unwrap, ApiError } from "@/lib/api/client";
import type { paths } from "@/lib/api/schema";
import type {
  AssistantCompanyCard,
  AssistantSession,
  AssistantScopes,
  AssistantSessionSummary,
  AssistantStatus,
  AssistantSuggestions,
} from "@/lib/api/assistant-types";
import type { CompanyRelationship } from "@/lib/api/company-types";
import type { ProposalBlockData } from "@/lib/api/assistant-types";

type Result<T> = { data: T; error: null } | { data: null; error: string };

function errorMessage(err: unknown) {
  return err instanceof ApiError ? err.message : "Error inesperado";
}

async function attempt<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { data: await fn(), error: null };
  } catch (err) {
    return { data: null, error: errorMessage(err) };
  }
}

export async function getAssistantStatus() {
  return attempt(async () =>
    unwrap<AssistantStatus>(await api.GET("/assistant/status")),
  );
}

export async function listAssistantSessions() {
  return attempt(async () =>
    unwrap<AssistantSessionSummary[]>(await api.GET("/assistant/sessions")),
  );
}

export async function getAssistantSession(id: string) {
  return attempt(async () =>
    unwrap<AssistantSession>(
      await api.GET("/assistant/sessions/{id}", { params: { path: { id } } }),
    ),
  );
}

// Ámbitos (qué puede hacer el chat en cada pantalla) y modelos elegibles.
export async function getAssistantScopes() {
  return attempt(async () =>
    unwrap<AssistantScopes>(await api.GET("/assistant/scopes")),
  );
}

// Tarjetas del chat vacío de una pantalla (dinámicas en `all` y `summary`).
type SuggestionScope = NonNullable<
  NonNullable<paths["/assistant/suggestions"]["get"]["parameters"]["query"]>["scope"]
>;

export async function getAssistantSuggestions(scope: string) {
  return attempt(async () =>
    unwrap<AssistantSuggestions>(
      await api.GET("/assistant/suggestions", { params: { query: { scope: scope as SuggestionScope } } }),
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
      await api.POST("/assistant/sessions", {
        body: {
          scope: (opts?.scope ?? "all") as "all",
          ...(opts?.model ? { model: opts.model as "claude-sonnet-5-5" } : {}),
        },
      }),
    ),
  );
}

// Propuestas del asistente: la persona confirma o rechaza desde la tarjeta del
// chat. Confirmar ejecuta la acción en la API con la clave web (el agente no
// puede). Tras confirmar se revalida Perfil, donde suelen verse los cambios.
export async function confirmProposal(
  id: string,
): Promise<Result<ProposalBlockData>> {
  const result = await attempt(async () =>
    unwrap<ProposalBlockData>(
      await api.POST("/assistant/proposals/{id}/confirm", {
        params: { path: { id } },
      }),
    ),
  );
  if (result.error === null) revalidatePath("/profile");
  return result;
}

export async function rejectProposal(
  id: string,
): Promise<Result<ProposalBlockData>> {
  return attempt(async () =>
    unwrap<ProposalBlockData>(
      await api.POST("/assistant/proposals/{id}/reject", {
        params: { path: { id } },
      }),
    ),
  );
}

export async function deleteAssistantSession(
  id: string,
): Promise<{ error: string | null }> {
  const res = await api.DELETE("/assistant/sessions/{id}", {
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
  const res = await api.DELETE("/assistant/sessions/{id}/run", {
    params: { path: { id } },
  });
  // 404: ya no había nada en marcha; para la persona es lo mismo.
  if (res.response.ok || res.response.status === 404) return { error: null };
  return { error: res.response.statusText || "No se pudo detener" };
}

// «Añadir a empresas» desde una tarjeta que el asistente solo propuso: la
// persona confirma; la API reconcilia por dominio/nombre (sin duplicar).
export async function addProposedCompany(
  card: AssistantCompanyCard,
): Promise<Result<{ targetId: string; companyId: string }>> {
  const relationship: CompanyRelationship =
    card.relationship === "EMPLOYER" || card.relationship === "BOTH"
      ? card.relationship
      : "CLIENT";
  const result = await attempt(async () =>
    unwrap<{ id: string; companyId: string }>(
      await api.POST("/company-targets", {
        body: {
          company: {
            name: card.name,
            website: card.website,
            city: card.city,
            country: card.country,
            industry: card.industry,
          },
          relationship,
          reason: card.reason,
          path: "ASSISTANT",
          discoveredBy: "ASSISTANT",
          priority: 0,
        },
      }),
    ),
  );
  if (result.error !== null) return result;
  revalidatePath("/companies");
  return {
    data: { targetId: result.data.id, companyId: result.data.companyId },
    error: null,
  };
}
