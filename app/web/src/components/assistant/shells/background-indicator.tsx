"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { AgentPlanActivity } from "@/lib/api/agent-plan-types";
import { cn } from "@/lib/utils";
import { actionLabel, formatDuration, subagentName } from "../plans/labels";
import { usePlanActivity } from "../state/plan-activity-provider";

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [active]);
  return now;
}

function elapsed(startedAt: string | null, now: number): string {
  if (!startedAt) return "";
  return formatDuration(now - new Date(startedAt).getTime());
}

function ActivityList({ activity, onOpenPlan }: { activity: AgentPlanActivity; onOpenPlan: (planId: string) => void }) {
  const now = useNow(true);
  // Planes aprobados que aún no tienen un paso en marcha ni en cola.
  const idlePlans = activity.plans.filter((p) => !activity.steps.some((s) => s.planId === p.id));
  return (
    <ul className="max-h-72 space-y-1 overflow-y-auto" aria-label="Pasos en segundo plano">
      {activity.steps.map((s) => (
        <li key={`${s.planId}:${s.order}`}>
          <button
            type="button"
            onClick={() => onOpenPlan(s.planId)}
            className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="font-medium">{subagentName(s.subagentType)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {s.status === "QUEUED" ? "En cola" : elapsed(s.startedAt, now)}
              </span>
            </span>
            <span className="block truncate">{s.title}</span>
            {s.status === "RUNNING" && (
              <span className="block truncate text-xs text-emerald-700 dark:text-emerald-400">{actionLabel(s.currentAction) ?? "Empezando…"}</span>
            )}
            <span className="block truncate text-xs text-muted-foreground">Plan: {s.planTitle}</span>
          </button>
        </li>
      ))}
      {idlePlans.map((p) => (
        <li key={p.id}>
          <button
            type="button"
            onClick={() => onOpenPlan(p.id)}
            className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span className="font-medium">Plan preparándose</span>
            <span className="block truncate text-xs text-muted-foreground">{p.title}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

// Presentación pura (la usa también la galería del design system).
export function BackgroundIndicatorView({
  activity,
  onOpenPlan,
  className,
}: {
  activity: AgentPlanActivity;
  onOpenPlan: (planId: string) => void;
  className?: string;
}) {
  const count = activity.steps.length + activity.plans.filter((p) => !activity.steps.some((s) => s.planId === p.id)).length;
  if (count === 0) return null;
  const working = activity.steps.filter((s) => s.status === "RUNNING").length;
  return (
    <div data-testid="background-indicator" className={className}>
      <Popover>
        <PopoverTrigger
          render={
            <Button type="button" variant="outline" size="sm" className="rounded-full bg-background shadow-md" />
          }
          aria-label={`En segundo plano: ${working} trabajando, ${count} en total`}
        >
          <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden />
          En segundo plano
          <span aria-hidden className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
            {count}
          </span>
        </PopoverTrigger>
        <PopoverContent align="end" side="top" className="w-80">
          <p className="mb-1 px-2 text-xs font-medium text-muted-foreground">Subagentes del asistente</p>
          <ActivityList activity={activity} onOpenPlan={onOpenPlan} />
          <div className="mt-2 border-t pt-2 text-right">
            <Link href="/agent?tab=planes" className="text-xs underline-offset-2 hover:underline">
              Ver todos los planes
            </Link>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

// Sobre el launcher (o el panel fijado), visible en cualquier pantalla con actividad.
export function BackgroundIndicator({ onPage, hidden }: { onPage: boolean; hidden: boolean }) {
  const { activity, openPlan } = usePlanActivity();
  if (hidden) return null;
  return (
    <BackgroundIndicatorView
      activity={activity}
      onOpenPlan={openPlan}
      className={cn(
        "fixed z-40 right-[calc(var(--assistant-dock,0px)+1.5rem)]",
        onPage ? "bottom-6" : "bottom-[5.25rem]",
      )}
    />
  );
}
