"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { runPlanAction, type PlanAction } from "./plan-api";

/** Aprobar, rechazar o cancelar un plan, una vez aunque se pulse dos. Después lo vuelve a pedir. */
export function usePlanDecision(planId: string, hash: string | undefined, refresh: () => Promise<unknown>) {
  const [busy, setBusy] = useState<PlanAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const deciding = useRef(false);

  async function act(action: PlanAction) {
    if (deciding.current) return;
    deciding.current = true;
    setBusy(action);
    setError(null);
    try {
      const res = await runPlanAction(planId, action, hash);
      if (res.error !== null) {
        setError(res.error);
        toast.error(res.error);
      } else if (action === "approve") toast.success("Plan aprobado: empieza en segundo plano");
      if (res.error === null || res.status === 409 || res.status === 410) await refresh();
    } finally {
      deciding.current = false;
      setBusy(null);
    }
  }
  return { busy, error, act };
}
