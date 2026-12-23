import type { AgentPlan } from "@/lib/api/agent-plan-types";

// Cliente del navegador de los route handlers /api/agent-plans (proxy con la clave web).

export type PlanResult<T> = { data: T; error: null } | { data: null; error: string; status: number };

export type PlanAction = "approve" | "reject" | "cancel";

/** Mensaje claro por código: 409 = ya no está pendiente, 410 = caducó. */
export function planErrorMessage(status: number, action?: PlanAction): string {
  if (status === 409)
    return action === "cancel"
      ? "El plan ya terminó o se canceló: no hay nada que cancelar."
      : "Este plan ya no está pendiente: alguien lo decidió o cambió. Actualizo su estado.";
  if (status === 410) return "El plan caducó. Pídele al asistente que lo proponga de nuevo.";
  if (status === 401) return "Tu sesión se ha cerrado. Vuelve a entrar.";
  if (status === 403) return "Tu rol no permite hacer esto. Pídeselo a quien administra los usuarios.";
  if (status === 404) return "No se encontró el plan.";
  if (status === 502 || status === 503) return "La API de Chismoso no responde. Inténtalo de nuevo en un momento.";
  return "No se pudo completar la acción. Inténtalo de nuevo.";
}

export async function fetchPlan(id: string, signal?: AbortSignal): Promise<PlanResult<AgentPlan>> {
  try {
    const res = await fetch(`/api/agent-plans/${encodeURIComponent(id)}`, { cache: "no-store", signal });
    if (!res.ok) return { data: null, error: res.status === 401 || res.status === 403 ? planErrorMessage(res.status) : "No se pudo cargar el plan.", status: res.status };
    return { data: (await res.json()) as AgentPlan, error: null };
  } catch {
    return { data: null, error: "No se pudo cargar el plan.", status: 0 };
  }
}

export async function runPlanAction(id: string, action: PlanAction, hash?: string): Promise<PlanResult<unknown>> {
  try {
    const res = await fetch(`/api/agent-plans/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(action === "approve" ? { hash } : {}),
    });
    if (!res.ok) return { data: null, error: planErrorMessage(res.status, action), status: res.status };
    return { data: await res.json().catch(() => null), error: null };
  } catch {
    return { data: null, error: planErrorMessage(0), status: 0 };
  }
}
