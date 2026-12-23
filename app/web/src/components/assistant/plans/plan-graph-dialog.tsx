"use client";

import { useState } from "react";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { AgentPlanStep } from "@/lib/api/agent-plan-types";
import type { AgentPlan } from "@/lib/api/agent-plan-types";
import { PlanGraph } from "./plan-graph";
import { PlanStepDialog } from "./plan-step-dialog";
import { usePlanEvents } from "./use-plan-events";
import { runPlanAction } from "./plan-api";
import { skillName } from "./labels";
import { PlanContemplates, PlanQuestions, PlanStatusBadge, budgetText } from "./plan-parts";

// Plan entero con su grafo en vivo. Lo reutilizan la tarjeta del chat, el indicador
// «En segundo plano» y la pestaña Planes. Cerrado no pide nada ni abre el stream.
export function PlanGraphDialog({
  planId,
  open,
  onOpenChange,
  plan: given,
  onRefresh,
}: {
  planId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Plan en vivo del padre: si se pasa, el diálogo no pide ni escucha nada por su cuenta. */
  plan?: AgentPlan | null;
  /** Con `plan`, cómo refrescarlo tras cancelar. */
  onRefresh?: () => unknown;
}) {
  const own = usePlanEvents(open && given === undefined ? planId : null);
  const plan = given === undefined ? own.plan : given;
  const loading = given === undefined ? own.loading : false;
  const error = given === undefined ? own.error : null;
  const refresh = given === undefined ? own.refresh : async () => void (await onRefresh?.());
  const [selected, setSelected] = useState<AgentPlanStep | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const step = selected && plan ? (plan.steps.find((s) => s.order === selected.order) ?? selected) : selected;
  const active = plan?.status === "APPROVED" || plan?.status === "RUNNING";

  async function cancel() {
    setCancelling(true);
    const res = await runPlanAction(planId, "cancel");
    if (res.error !== null) toast.error(res.error);
    await refresh();
    setCancelling(false);
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => onOpenChange(o)}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{plan?.title ?? "Plan del asistente"}</DialogTitle>
            <DialogDescription>{plan ? skillName(plan.skill) : "Plan en segundo plano"}</DialogDescription>
          </DialogHeader>
          {loading && <p className="text-xs text-muted-foreground">Cargando el plan…</p>}
          {error && !plan && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          {plan && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <PlanStatusBadge status={plan.status} />
                <span className="text-xs text-muted-foreground">{budgetText(plan.budget)}. Usadas: {plan.claudeCalls}.</span>
              </div>
              <PlanGraph steps={plan.steps} onSelect={setSelected} selectedOrder={selected?.order} />
              {plan.summary && <p className="text-sm">{plan.summary}</p>}
              {plan.error && <p className="text-xs text-destructive">{plan.error}</p>}
              <PlanQuestions plan={plan} />
              <PlanContemplates plan={plan} />
              {active && (
                <Button type="button" size="sm" variant="outline" onClick={cancel} disabled={cancelling}>
                  {cancelling ? <Loader2 className="animate-spin" /> : <X />} Cancelar plan
                </Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
      <PlanStepDialog step={step} open={selected !== null} onOpenChange={(o) => !o && setSelected(null)} />
    </>
  );
}
