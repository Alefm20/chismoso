"use client";

import { useLayoutEffect, useRef, useState } from "react";
import {
  Ban,
  CircleCheck,
  CircleHelp,
  CircleSlash,
  CircleX,
  Clock,
  Loader2,
  Minus,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { AgentPlanStep, AgentPlanStepStatus } from "@/lib/api/agent-plan-types";
import { actionLabel, stepBadgeVariant, stepStatusLabel, subagentName } from "./labels";

const stepIcon: Record<AgentPlanStepStatus, LucideIcon> = {
  PENDING: Minus,
  QUEUED: Clock,
  RUNNING: Loader2,
  DONE: CircleCheck,
  DONE_WITH_CONCERNS: TriangleAlert,
  NEEDS_CONTEXT: CircleHelp,
  BLOCKED: Ban,
  FAILED: CircleX,
  SKIPPED: CircleSlash,
  CANCELLED: CircleSlash,
};

/** Estado del paso: icono + texto (el color nunca es lo único que lo dice). */
export function StepStatusBadge({ status }: { status: AgentPlanStepStatus }) {
  const Icon = stepIcon[status];
  return (
    <Badge variant={stepBadgeVariant(status)} className="shrink-0">
      <Icon className={cn("size-3", status === "RUNNING" && "motion-safe:animate-spin")} aria-hidden />
      {stepStatusLabel[status]}
    </Badge>
  );
}

export function groupByWave(steps: AgentPlanStep[]): { wave: number; steps: AgentPlanStep[] }[] {
  const byWave = new Map<number, AgentPlanStep[]>();
  for (const s of [...steps].sort((a, b) => a.wave - b.wave || a.order - b.order)) {
    byWave.set(s.wave, [...(byWave.get(s.wave) ?? []), s]);
  }
  return [...byWave].map(([wave, items]) => ({ wave, steps: items }));
}

const nodeTone: Partial<Record<AgentPlanStepStatus, string>> = {
  RUNNING: "border-primary ring-1 ring-primary/40 motion-safe:animate-pulse",
  FAILED: "border-destructive/60",
  BLOCKED: "border-destructive/60",
  NEEDS_CONTEXT: "border-destructive/60",
  DONE: "border-foreground/30",
  SKIPPED: "border-dashed text-muted-foreground",
  CANCELLED: "border-dashed text-muted-foreground",
};

interface Link {
  key: string;
  d: string;
  done: boolean;
}

// Grafo por oleadas: una columna por ola (los pasos de una ola corren en paralelo) y
// una curva desde cada dependencia hasta el paso que la espera. Sin librería: las
// curvas son un SVG decorativo (aria-hidden); la dependencia también está escrita en
// cada nodo («Tras el paso 1, 2»).
export function PlanGraph({
  steps,
  onSelect,
  selectedOrder,
}: {
  steps: AgentPlanStep[];
  onSelect: (step: AgentPlanStep) => void;
  selectedOrder?: number | null;
}) {
  const waves = groupByWave(steps);
  const box = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<number, HTMLElement>());
  const [links, setLinks] = useState<{ w: number; h: number; paths: Link[] }>({ w: 0, h: 0, paths: [] });

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const origin = el.getBoundingClientRect();
      const paths: Link[] = [];
      for (const s of steps) {
        const to = nodes.current.get(s.order)?.getBoundingClientRect();
        for (const dep of s.dependsOn ?? []) {
          const from = nodes.current.get(dep)?.getBoundingClientRect();
          if (!from || !to) continue;
          const x1 = from.right - origin.left;
          const y1 = from.top + from.height / 2 - origin.top;
          const x2 = to.left - origin.left;
          const y2 = to.top + to.height / 2 - origin.top;
          const dx = Math.max(12, (x2 - x1) / 2);
          const source = steps.find((o) => o.order === dep);
          paths.push({
            key: `${dep}-${s.order}`,
            d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
            done: source?.status === "DONE" || source?.status === "DONE_WITH_CONCERNS",
          });
        }
      }
      setLinks({ w: origin.width, h: origin.height, paths });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [steps]);

  return (
    <div className="overflow-x-auto pb-1" data-testid="plan-graph">
      <div ref={box} className="relative w-max min-w-full">
        <svg
          aria-hidden
          focusable="false"
          className="pointer-events-none absolute inset-0 text-border"
          width={links.w}
          height={links.h}
        >
          {links.paths.map((p) => (
            <path
              key={p.key}
              d={p.d}
              fill="none"
              stroke="currentColor"
              strokeWidth={p.done ? 2 : 1.5}
              strokeDasharray={p.done ? undefined : "4 3"}
              className={p.done ? "text-foreground/40" : undefined}
            />
          ))}
        </svg>
        <ol aria-label="Pasos del plan, agrupados por ola" className="relative flex gap-10">
          {waves.map(({ wave, steps: items }) => (
            <li key={wave} aria-label={`Ola ${wave}`} className="w-44 shrink-0 space-y-2">
              <p aria-hidden className="text-[0.7rem] font-medium uppercase tracking-wide text-muted-foreground">
                Ola {wave}
              </p>
              <ul className="space-y-3">
                {items.map((s) => (
                  <li key={s.order}>
                    <button
                      type="button"
                      ref={(node) => {
                        if (node) nodes.current.set(s.order, node);
                        else nodes.current.delete(s.order);
                      }}
                      aria-haspopup="dialog"
                      aria-current={selectedOrder === s.order ? "true" : undefined}
                      onClick={() => onSelect(s)}
                      className={cn(
                        "flex w-full flex-col items-start gap-1 rounded-lg border bg-background p-2 text-left text-xs",
                        "hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                        selectedOrder === s.order && "bg-muted",
                        nodeTone[s.status],
                      )}
                    >
                      <span className="text-muted-foreground">Paso {s.order}</span>
                      <StepStatusBadge status={s.status} />
                      <span className="text-muted-foreground">{subagentName(s.subagentType)}</span>
                      <span className="font-medium">{s.title}</span>
                      {s.status === "RUNNING" && (
                        <span className="flex items-center gap-1 text-[0.7rem] text-emerald-700 dark:text-emerald-400" data-testid="step-action">
                          <span aria-hidden className="size-1.5 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
                          {actionLabel(s.currentAction) ?? "Empezando…"}
                        </span>
                      )}
                      {(s.dependsOn?.length ?? 0) > 0 && (
                        <span className="text-[0.7rem] text-muted-foreground">Tras el paso {s.dependsOn?.join(", ")}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
