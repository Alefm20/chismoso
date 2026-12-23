"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ListChecks, Loader2, Maximize2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AgentPlan, AgentPlanStatus, AgentPlanStep } from "@/lib/api/agent-plan-types";
import type { PlanBlockData } from "@/lib/api/assistant-types";
import { PlanGraph } from "../plans/plan-graph";
import { PlanGraphDialog } from "../plans/plan-graph-dialog";
import { PlanStepDialog } from "../plans/plan-step-dialog";
import { usePlanEvents } from "../plans/use-plan-events";
import { runPlanAction, type PlanAction } from "../plans/plan-api";
import { skillName } from "../plans/labels";
import { PlanContemplates, PlanQuestions, PlanStatusBadge, PlanWaveList, budgetText } from "../plans/plan-parts";

const finishedNote: Partial<Record<AgentPlanStatus, string>> = {
  REJECTED: "Rechazado: no se ha hecho nada",
  EXPIRED: "Caducó: pídeselo de nuevo al asistente",
  CANCELLED: "Cancelado",
};

// Plan que el asistente propone y solo la persona aprueba (patrón de ProposalCard).
// El estado real se pide a la API al montar (la tarjeta puede estar en una conversación
// antigua) y, una vez aprobado, se sigue en vivo con el grafo de pasos.
export function PlanCard({
  block,
  onChange,
  preview,
}: {
  block: PlanBlockData;
  onChange?: (patch: { status: AgentPlanStatus }) => void;
  /** Datos de ejemplo (galería del design system): sin API, sin stream y sin acciones. */
  preview?: AgentPlan;
}) {
  const live = usePlanEvents(preview ? null : block.planId);
  const plan = preview ?? live.plan;
  const loadError = preview ? null : live.error;
  const refresh = live.refresh;
  const [busy, setBusy] = useState<PlanAction | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AgentPlanStep | null>(null);
  const [wide, setWide] = useState(false);

  const status: AgentPlanStatus = plan?.status ?? block.status;
  const reported = useRef(block.status);
  useEffect(() => {
    if (status !== reported.current) {
      reported.current = status;
      onChange?.({ status });
    }
  }, [status, onChange]);

  async function act(action: PlanAction) {
    setBusy(action);
    setActionError(null);
    const res = await runPlanAction(block.planId, action, plan?.hash ?? block.hash);
    if (res.error !== null) {
      setActionError(res.error);
      toast.error(res.error);
      if (res.status === 409 || res.status === 410) await refresh();
    } else {
      if (action === "approve") toast.success("Plan aprobado: empieza en segundo plano");
      await refresh();
    }
    setBusy(null);
  }

  const proposed = status === "PROPOSED";
  const active = status === "APPROVED" || status === "RUNNING";
  const liveStep = selected && plan ? (plan.steps.find((s) => s.order === selected.order) ?? selected) : selected;

  return (
    <li
      className={cn(
        "rounded-lg border p-3 text-sm",
        proposed ? "border-dashed border-border" : "border-border",
        status === "NEEDS_ATTENTION" && "border-destructive/50",
      )}
    >
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <ListChecks className="size-3.5" aria-hidden />
        {proposed ? "El asistente propone un plan en segundo plano — lo decides tú" : "Plan del asistente en segundo plano"}
      </p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-2">
        <p className="font-medium">{plan?.title ?? block.title}</p>
        <PlanStatusBadge status={status} />
      </div>
      {plan && (
        <p data-testid="plan-skill" className="text-xs text-muted-foreground">
          {skillName(plan.skill)}
        </p>
      )}

      {!plan && !loadError && <p className="mt-2 text-xs text-muted-foreground">Cargando el plan…</p>}
      {loadError && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {loadError}
        </p>
      )}

      {plan && (
        <div className="mt-2 space-y-2">
          {proposed ? (
            <>
              <PlanQuestions plan={plan} />
              <PlanWaveList plan={plan} />
              <PlanContemplates plan={plan} />
              <p className="text-xs text-muted-foreground">
                {budgetText(plan.budget)}.
              </p>
            </>
          ) : (
            <>
              <PlanGraph steps={plan.steps} onSelect={setSelected} selectedOrder={selected?.order} />
              {plan.summary && <p className="text-xs">{plan.summary}</p>}
              {plan.error && <p className="text-xs text-destructive">{plan.error}</p>}
              <details className="space-y-2 text-xs">
                <summary className="cursor-pointer text-muted-foreground">Detalles del plan</summary>
                <div className="mt-2 space-y-2">
                  <PlanQuestions plan={plan} />
                  <PlanContemplates plan={plan} />
                  <p className="text-muted-foreground">
                    {budgetText(plan.budget)}. Usadas: {plan.claudeCalls}.
                  </p>
                </div>
              </details>
            </>
          )}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {proposed ? (
          <>
            <Button type="button" size="xs" onClick={() => act("approve")} disabled={busy !== null || !plan || !!preview}>
              {busy === "approve" ? <Loader2 className="animate-spin" /> : <Check />} Aprobar
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={() => act("reject")} disabled={busy !== null || !plan || !!preview}>
              {busy === "reject" ? <Loader2 className="animate-spin" /> : <X />} Rechazar
            </Button>
            <span className="text-xs text-muted-foreground">No empieza nada hasta que apruebes.</span>
          </>
        ) : (
          <>
            {active && (
              <Button type="button" size="xs" variant="outline" onClick={() => act("cancel")} disabled={busy !== null || !!preview}>
                {busy === "cancel" ? <Loader2 className="animate-spin" /> : <X />} Cancelar plan
              </Button>
            )}
            {plan && !preview && (
              <Button type="button" size="xs" variant="ghost" onClick={() => setWide(true)}>
                <Maximize2 /> Ver en grande
              </Button>
            )}
            <span role="status" className="text-xs text-muted-foreground">
              {finishedNote[status] ?? ""}
            </span>
          </>
        )}
      </div>
      {actionError && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {actionError}
        </p>
      )}

      <PlanStepDialog step={liveStep} open={selected !== null} onOpenChange={(o) => !o && setSelected(null)} />
      {wide && plan && <PlanGraphDialog planId={block.planId} plan={plan} onRefresh={refresh} open onOpenChange={(o) => !o && setWide(false)} />}
    </li>
  );
}
