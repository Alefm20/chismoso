"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type { AgentPlanActivity, AgentPlanEvent, AgentPlanStatus } from "@/lib/api/agent-plan-types";
import { PlanGraphDialog } from "../plans/plan-graph-dialog";
import { openEventChannel } from "../plans/event-channel";
import { fetchPlan } from "../plans/plan-api";
import { planStatusLabel } from "../plans/labels";

// Actividad de los planes en segundo plano, para TODA la app: una sola conexión SSE
// global (/api/agent-plans/events) cuyos eventos solo avisan de que algo cambió; la
// verdad se vuelve a pedir a /activity con debounce. Si el stream falla o la API
// responde 503 (máx. 20 conexiones), se sondea cada 30 s y se reabre con espera creciente.
// Con 401 o 403 no se insiste: se avisa con `onAccess` y se espera a que `paused` vuelva a false. Con la pestaña oculta no
// hay stream ni sondeo; al volver se pide de nuevo y se reconecta.

export const ACTIVITY_URL = "/api/agent-plans/activity";
export const EVENTS_URL = "/api/agent-plans/events";
const EVENT_TYPES = ["plan.status", "step.status", "step.action", "wave.coordinated"] as const;

/** Estados en los que el plan ya no avanza y merece aviso. */
const NOTIFY_STATUSES: AgentPlanStatus[] = ["DONE", "FAILED", "NEEDS_ATTENTION", "CANCELLED"];

export const EMPTY_ACTIVITY: AgentPlanActivity = { steps: [], plans: [] };

interface PlanActivityState {
  activity: AgentPlanActivity;
  /** Subagentes trabajando ahora (los que esperan en la cola no cuentan). */
  running: number;
  /** Abre el grafo del plan en el modal compartido. */
  openPlan: (planId: string) => void;
}

const PlanActivityContext = createContext<PlanActivityState | null>(null);

interface Options {
  children: React.ReactNode;
  /** Sin acceso: ni canal ni sondeo. */
  paused?: boolean;
  /** 401 o 403 de la API. */
  onAccess?: (status: 401 | 403) => void;
  debounceMs?: number;
  pollMs?: number;
}

export function PlanActivityProvider({ children, paused = false, onAccess, debounceMs = 400, pollMs = 30_000 }: Options) {
  const [activity, setActivity] = useState<AgentPlanActivity>(EMPTY_ACTIVITY);
  const [viewing, setViewing] = useState<{ id: string; open: boolean } | null>(null);
  const known = useRef(new Set<string>()); // planes vistos en marcha
  const notified = useRef(new Set<string>());

  const openPlan = useCallback((planId: string) => setViewing({ id: planId, open: true }), []);

  // Un plan que deja de estar activo: se mira cómo acabó y, si es terminal, se avisa una vez.
  const settle = useCallback(async (planId: string) => {
    if (notified.current.has(planId)) return;
    const res = await fetchPlan(planId);
    if (res.error !== null) return;
    const { status, title } = res.data;
    // Salió de /activity sin acabar en un estado avisable: no se vuelve a preguntar por él.
    if (!NOTIFY_STATUSES.includes(status)) known.current.delete(planId);
    if (!NOTIFY_STATUSES.includes(status) || notified.current.has(planId)) return;
    notified.current.add(planId);
    known.current.delete(planId);
    const message = `${title}: ${planStatusLabel[status].toLowerCase()}`;
    const options = { action: { label: "Ver", onClick: () => setViewing({ id: planId, open: true }) } };
    if (status === "FAILED" || status === "NEEDS_ATTENTION") toast.error(message, options);
    else toast(message, options);
  }, []);

  /** Devuelve el estado HTTP; 0 si no hubo respuesta. */
  const load = useCallback(async (): Promise<number> => {
    try {
      const res = await fetch(ACTIVITY_URL, { cache: "no-store" });
      if (res.status === 401 || res.status === 403) onAccess?.(res.status);
      if (!res.ok) return res.status;
      const next = (await res.json()) as AgentPlanActivity;
      const now = new Set(next.plans.map((p) => p.id));
      for (const id of known.current) if (!now.has(id)) void settle(id);
      for (const id of now) known.current.add(id);
      setActivity(next);
      return 200;
    } catch {
      // Sin red: se queda lo último que se supo.
      return 0;
    }
  }, [settle, onAccess]);

  useEffect(() => {
    if (typeof window === "undefined" || paused) return;
    let close: (() => void) | null = null;
    let debounce: number | null = null;
    let poll: number | null = null;
    let disposed = false;

    const schedule = () => {
      if (debounce !== null) window.clearTimeout(debounce);
      debounce = window.setTimeout(() => {
        debounce = null;
        void load();
      }, debounceMs);
    };
    const stopPoll = () => {
      if (poll !== null) window.clearInterval(poll);
      poll = null;
    };
    const startPoll = () => {
      if (poll !== null || disposed) return;
      poll = window.setInterval(() => void load(), pollMs);
    };
    const onEvent = (e: Event) => {
      schedule();
      if (e.type !== "plan.status") return;
      try {
        const data = JSON.parse((e as MessageEvent<string>).data) as Partial<AgentPlanEvent>;
        if (data.planId && NOTIFY_STATUSES.includes(data.status as AgentPlanStatus)) void settle(data.planId);
      } catch {
        // Evento sin datos útiles: el re-GET de /activity basta.
      }
    };
    function connect() {
      if (close !== null || disposed || document.hidden) return;
      if (typeof EventSource === "undefined") {
        startPoll();
        return;
      }
      close = openEventChannel({
        url: EVENTS_URL,
        types: EVENT_TYPES,
        onEvent,
        onOpen: stopPoll,
        onDown: startPoll,
        probe: load,
        onLost: stopPoll,
      });
    }
    const disconnect = () => {
      close?.();
      close = null;
      stopPoll();
      if (debounce !== null) window.clearTimeout(debounce);
      debounce = null;
    };
    const onVisibility = () => {
      if (document.hidden) {
        disconnect();
        return;
      }
      void load();
      connect();
    };

    if (!document.hidden) {
      queueMicrotask(() => {
        if (!disposed) void load();
      });
      connect();
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      disconnect();
    };
  }, [load, settle, paused, debounceMs, pollMs]);

  const running = activity.steps.filter((s) => s.status === "RUNNING").length;
  const value = useMemo<PlanActivityState>(() => ({ activity, running, openPlan }), [activity, running, openPlan]);

  return (
    <PlanActivityContext.Provider value={value}>
      {children}
      {viewing && (
        <PlanGraphDialog
          planId={viewing.id}
          open={viewing.open}
          onOpenChange={(o) => setViewing((v) => (v ? { ...v, open: o } : v))}
        />
      )}
    </PlanActivityContext.Provider>
  );
}

export function usePlanActivity(): PlanActivityState {
  const ctx = useContext(PlanActivityContext);
  if (!ctx) throw new Error("usePlanActivity must be used within a PlanActivityProvider");
  return ctx;
}

/** Fuera del proveedor (galería, tests sueltos) devuelve null. */
export function useOptionalPlanActivity() {
  return useContext(PlanActivityContext);
}
