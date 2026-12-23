"use client";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { AgentPlanActivity } from "@/lib/api/agent-plan-types";
import { cn } from "@/lib/utils";
import { actionLabel, subagentName } from "../plans/labels";

type Summary = { working: number; preparing: number; queued: number; planIds: string[] };

export function summarize(activity: AgentPlanActivity): Summary {
  const working = activity.steps.filter((s) => s.status === "RUNNING").length;
  const busyPlans = new Set(activity.steps.map((s) => s.planId));
  const planIds = [...new Set([...activity.plans.map((p) => p.id), ...busyPlans])];
  const preparing = planIds.filter((id) => !busyPlans.has(id)).length;
  const queued = activity.steps.filter((s) => s.status === "QUEUED").length;
  return { working, preparing, queued, planIds };
}

export function chipText({ working, preparing, queued }: Summary): string {
  if (working > 0) return working === 1 ? "1 subagente" : `${working} subagentes`;
  if (queued > 0) return queued === 1 ? "1 subagente en cola" : `${queued} subagentes en cola`;
  return preparing <= 1 ? "Preparando plan" : `Preparando ${preparing} planes`;
}

function Dot({ live }: { live: boolean }) {
  return (
    <span aria-hidden className="relative flex size-2">
      {live && <span className="absolute inline-flex size-full rounded-full bg-emerald-500 opacity-60 motion-safe:animate-ping" />}
      <span className={cn("relative inline-flex size-2 rounded-full", live ? "bg-emerald-500" : "bg-amber-500")} />
    </span>
  );
}

// Presentación pura (la usa también la galería del design system).
// Un plan activo: el clic abre su grafo. Varios: lista corta para elegir.
export function SubagentsChipView({ activity, onOpenPlan }: { activity: AgentPlanActivity; onOpenPlan: (planId: string) => void }) {
  const summary = summarize(activity);
  if (summary.planIds.length === 0) return null;
  const live = summary.working > 0;
  const text = chipText(summary);
  const label = live ? `${text} trabajando. Ver el plan` : `${text}. Ver el plan`;
  const trigger = (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="ml-auto shrink-0 gap-1.5 rounded-full text-muted-foreground hover:text-foreground"
      aria-label={label}
      data-testid="subagents-chip"
      // Solo con un plan: con varios, el clic lo gestiona el PopoverTrigger.
      {...(summary.planIds.length === 1 ? { onClick: () => onOpenPlan(summary.planIds[0]) } : {})}
    >
      <Dot live={live} />
      <span>{text}</span>
    </Button>
  );
  if (summary.planIds.length === 1) return trigger;

  const titles = new Map<string, string>();
  for (const p of activity.plans) titles.set(p.id, p.title);
  for (const s of activity.steps) titles.set(s.planId, s.planTitle);
  return (
    <Popover>
      <PopoverTrigger render={trigger} />
      <PopoverContent align="end" side="top" className="w-80">
        <p className="mb-1 px-2 text-xs font-medium text-muted-foreground">Planes en marcha</p>
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {summary.planIds.map((id) => {
            const steps = activity.steps.filter((s) => s.planId === id && s.status === "RUNNING");
            return (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => onOpenPlan(id)}
                  className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="block truncate font-medium">{titles.get(id)}</span>
                  {steps.length === 0 ? (
                    <span className="block text-xs text-muted-foreground">Preparando…</span>
                  ) : (
                    steps.map((s) => (
                      <span key={s.order} className="block truncate text-xs text-muted-foreground">
                        {subagentName(s.subagentType)} · {actionLabel(s.currentAction) ?? "Empezando…"}
                      </span>
                    ))
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
