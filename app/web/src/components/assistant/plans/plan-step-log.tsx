"use client";

import { AlertCircle, Check, Loader2 } from "lucide-react";
import type { AgentPlanStep } from "@/lib/api/agent-plan-types";
import { formatDuration } from "./labels";

/** Una tool que usó el subagente (GET /agent-plans/:id → steps[].actions). */
export interface AgentPlanStepAction {
  id: string;
  tool: string;
  input: string | null;
  result: string | null;
  /** null mientras la tool está en marcha. */
  ok: boolean | null;
  startedAt: string;
  finishedAt: string | null;
}

export type AgentPlanStepWithLog = AgentPlanStep & { actions?: AgentPlanStepAction[] };

const time = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

// Nombre legible: sin el prefijo MCP y con espacios.
export function toolName(tool: string): string {
  return tool.replace(/^mcp__[^_]+__/, "").replace(/_/g, " ");
}

function took(a: AgentPlanStepAction): string | null {
  if (!a.finishedAt) return null;
  const ms = Date.parse(a.finishedAt) - Date.parse(a.startedAt);
  return Number.isFinite(ms) ? formatDuration(ms) : null;
}

// Sección «Registro»: cada acción del subagente en orden, en vivo mientras corre
// (el plan se vuelve a pedir con cada evento del stream).
export function PlanStepLog({ step }: { step: AgentPlanStepWithLog }) {
  const actions = step.actions;
  if (actions === undefined) return null;
  const running = step.status === "RUNNING";
  const id = `step-${step.order}-log`;
  return (
    <section aria-labelledby={id} className="space-y-1.5">
      <h3 id={id} className="text-xs font-medium text-muted-foreground">
        Registro{actions.length ? ` · ${actions.length} ${actions.length === 1 ? "acción" : "acciones"}` : ""}
      </h3>
      {actions.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {running ? "Arrancando: todavía no ha usado ninguna herramienta." : step.status === "PENDING" || step.status === "QUEUED" ? "Aún no ha empezado." : "No usó herramientas."}
        </p>
      ) : (
        <ol aria-label="Acciones del subagente" aria-live={running ? "polite" : undefined} className="max-h-64 space-y-1 overflow-y-auto rounded-md bg-muted/40 p-2">
          {actions.map((a) => {
            const pending = a.ok === null && !a.finishedAt;
            const failed = a.ok === false;
            const d = took(a);
            return (
              <li key={a.id} className="text-xs">
                <div className="flex items-center gap-2">
                  {pending ? (
                    <Loader2 aria-label="En marcha" className="size-3.5 shrink-0 motion-safe:animate-spin text-muted-foreground" />
                  ) : failed ? (
                    <AlertCircle aria-label="Falló" className="size-3.5 shrink-0 text-destructive" />
                  ) : (
                    <Check aria-label="Hecha" className="size-3.5 shrink-0 text-emerald-600" />
                  )}
                  <time dateTime={a.startedAt} className="tabular-nums text-muted-foreground">
                    {time.format(new Date(a.startedAt))}
                  </time>
                  <span className="font-medium">{toolName(a.tool)}</span>
                  {d && <span className="ml-auto tabular-nums text-muted-foreground">{d}</span>}
                </div>
                {(a.input || a.result) && (
                  <p className={`ml-5.5 truncate ${failed ? "text-destructive" : "text-muted-foreground"}`} title={[a.input, a.result].filter(Boolean).join(" → ")}>
                    {a.input && <code className="break-all">{a.input}</code>}
                    {a.result && <span> → {a.result}</span>}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
