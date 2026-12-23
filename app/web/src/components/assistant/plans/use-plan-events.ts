"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { isAgentPlanTerminal, type AgentPlan } from "@/lib/api/agent-plan-types";
import { fetchPlan } from "./plan-api";

const EVENT_TYPES = ["plan.status", "step.status", "step.action", "wave.coordinated"] as const;

interface Options {
  /** Espera tras un evento antes de volver a pedir el plan (agrupa ráfagas). */
  debounceMs?: number;
  /** Espera antes de reabrir un stream caído. */
  retryMs?: number;
}

// Plan en vivo: lo pide al montar y, mientras está aprobado o en marcha, escucha el
// stream del proxy (/api/agent-plans/:id/events). Cada evento solo avisa de que algo
// cambió: se vuelve a pedir el plan entero. Con `planId` null no hace nada.
export function usePlanEvents(planId: string | null, { debounceMs = 300, retryMs = 3000 }: Options = {}) {
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const [loading, setLoading] = useState(planId !== null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const alive = useRef(true);
  const refreshTimer = useRef<number | null>(null);
  const load = useRef<() => Promise<AgentPlan | null>>(async () => null);

  const [prevId, setPrevId] = useState(planId);
  if (prevId !== planId) {
    setPrevId(planId);
    setPlan(null);
    setError(null);
    setLoading(planId !== null);
  }

  const status = plan?.status ?? null;
  const streaming = status === "APPROVED" || status === "RUNNING";

  // Carga (y recarga) del plan.
  useEffect(() => {
    alive.current = true;
    if (!planId) {
      load.current = async () => null;
      return;
    }
    const controller = new AbortController();
    load.current = async () => {
      const res = await fetchPlan(planId, controller.signal);
      if (!alive.current || controller.signal.aborted) return null;
      setLoading(false);
      if (res.error !== null) {
        setError(res.error);
        return null;
      }
      setError(null);
      setPlan(res.data);
      return res.data;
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
    let es: EventSource | null = null;
    let retry: number | null = null;
    let closed = false;

    const scheduleRefresh = () => {
      if (refreshTimer.current !== null) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => {
        refreshTimer.current = null;
        void load.current();
      }, debounceMs);
    };

    const open = () => {
      if (closed) return;
      const source = new EventSource(`/api/agent-plans/${encodeURIComponent(planId)}/events`);
      es = source;
      source.onopen = () => setLive(true);
      for (const type of EVENT_TYPES) source.addEventListener(type, scheduleRefresh);
      source.onerror = () => {
        // EventSource reintenta solo mientras readyState sea CONNECTING; si se cerró, se reabre aquí.
        scheduleRefresh();
        if (closed || source.readyState !== 2) return;
        source.close();
        setLive(false);
        retry = window.setTimeout(open, retryMs);
      };
    };
    open();

    return () => {
      closed = true;
      es?.close();
      if (retry !== null) window.clearTimeout(retry);
      setLive(false);
    };
  }, [planId, streaming, debounceMs, retryMs]);

  const refresh = useCallback(() => load.current(), []);
  const terminal = status !== null && isAgentPlanTerminal(status);
  return { plan, loading, error, live, terminal, refresh };
}
