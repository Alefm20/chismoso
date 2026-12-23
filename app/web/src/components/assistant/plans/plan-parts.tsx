"use client";

import { Badge } from "@/components/ui/badge";
import type { AgentPlan, AgentPlanStatus } from "@/lib/api/agent-plan-types";
import { groupByWave } from "./plan-graph";
import { planBadgeVariant, planStatusLabel, subagentName } from "./labels";

export function PlanStatusBadge({ status }: { status: AgentPlanStatus }) {
  return <Badge variant={planBadgeVariant(status)}>{planStatusLabel[status]}</Badge>;
}

export function budgetText(b: AgentPlan["budget"]): string {
  return `Hasta ${b.maxClaudeCalls} llamadas a Claude, ${b.maxTurnsPerStep} turnos por paso y ${b.maxMinutes} min`;
}

export function PlanQuestions({ plan }: { plan: AgentPlan }) {
  if (plan.questions.length === 0) return null;
  return (
    <section aria-label="Preguntas respondidas">
      <h4 className="text-xs font-medium text-muted-foreground">Preguntas respondidas</h4>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs">
        {plan.questions.map((q, i) => (
          <div key={i} className="contents">
            <dt className="text-muted-foreground">{q.question}</dt>
            <dd>{q.answer}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function PlanContemplates({ plan }: { plan: AgentPlan }) {
  if (plan.contemplates.length === 0) return null;
  return (
    <section aria-label="Este plan contempla">
      <h4 className="text-xs font-medium text-muted-foreground">Este plan contempla</h4>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
        {plan.contemplates.map((c, i) => (
          <li key={i}>{c}</li>
        ))}
      </ul>
    </section>
  );
}

// Pasos agrupados por ola con su subagente (vista previa antes de aprobar).
export function PlanWaveList({ plan }: { plan: AgentPlan }) {
  return (
    <ol aria-label="Pasos del plan por ola" className="space-y-2 text-xs">
      {groupByWave(plan.steps).map(({ wave, steps }) => (
        <li key={wave} aria-label={`Ola ${wave}`}>
          <p aria-hidden className="font-medium text-muted-foreground">
            Ola {wave}
            {steps.length > 1 ? " · en paralelo" : ""}
          </p>
          <ul className="mt-0.5 space-y-0.5">
            {steps.map((s) => (
              <li key={s.order}>
                <span className="text-muted-foreground">{subagentName(s.subagentType)}:</span> {s.title}
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}
