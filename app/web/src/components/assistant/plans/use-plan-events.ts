"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isAgentPlanTerminal, type AgentPlan } from "@/lib/api/agent-plan-types";
import { openEventChannel } from "./event-channel";
import { fetchPlan } from "./plan-api";

const EVENT_TYPES = ["plan.status", "step.status", "step.action", "wave.coordinated"] as const;

interface Options {
  /** Espera tras un evento antes de volver a pedir el plan (agrupa ráfagas). */
  debounceMs?: number;
  /** Primera espera antes de reabrir un stream caído; las siguientes crecen. */
  retryMs?: number;
}

// Plan en vivo: lo pide al montar y, mientras está aprobado o en marcha, escucha el
// stream del proxy (/api/agent-plans/:id/events). Cada evento solo avisa de que algo
// cambió: se vuelve a pedir el plan entero. Con `planId` null no hace nada.
export function usePlanEvents(planId: string | null, { debounceMs = 300, retryMs = 2000 }: Options = {}) {
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const [loading, setLoading] = useState(planId !== null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const alive = useRef(true);
  const refreshTimer = useRef<number | null>(null);
  /** Vuelve a pedir el plan y devuelve el estado HTTP (0: sin respuesta, o ya no interesa). */
  const load = useRef<() => Promise<number>>(async () => 0);
  const [lost, setLost] = useState(false);

  const [prevId, setPrevId] = useState(planId);
  if (prevId !== planId) {
    setPrevId(planId);
    setPlan(null);
    setError(null);
    setLost(false);
    setLoading(planId !== null);
  }

  const status = plan?.status ?? null;
  const streaming = !lost && (status === "APPROVED" || status === "RUNNING");

  // Carga (y recarga) del plan.
  useEffect(() => {
    alive.current = true;
    if (!planId) {
      load.current = async () => 0;
      return;
    }
    const controller = new AbortController();
    load.current = async () => {
      const res = await fetchPlan(planId, controller.signal);
      if (!alive.current || controller.signal.aborted) return 0;
      setLoading(false);
      if (res.error !== null) {
        setError(res.error);
        return res.status;
      }
      setError(null);
      setPlan(res.data);
      return 200;
    };
    void load.current();
    return () => {
      alive.current = false;
      controller.abort();
      if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = null;
    };
  }, [planId]);

  // Suscripción al stream mientras el plan no es terminal.
  useEffect(() => {
    if (!planId || !streaming || typeof EventSource === "undefined") return;
    const scheduleRefresh = () => {
      if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => {
        refreshTimer.current = null;
        void load.current();
      }, debounceMs);
    };

    const close = openEventChannel({
      url: `/api/agent-plans/${encodeURIComponent(planId)}/events`,
      types: EVENT_TYPES,
      onEvent: scheduleRefresh,
      onOpen: () => setLive(true),
      onDown: () => setLive(false),
      probe: () => load.current(),
      onLost: () => setLost(true),
      baseMs: retryMs,
    });
    return () => {
      close();
      setLive(false);
    };
  }, [planId, streaming, debounceMs, retryMs]);

  const refresh = useCallback(() => load.current(), []);
  const terminal = status !== null && isAgentPlanTerminal(status);
  return { plan, loading, error, live, terminal, refresh };
}
