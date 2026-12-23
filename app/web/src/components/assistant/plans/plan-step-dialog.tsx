"use client";

import Link from "next/link";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { AgentPlanStep } from "@/lib/api/agent-plan-types";
import { ToolStep } from "../ui/tool-step";
import { StepStatusBadge } from "./plan-graph";
import { PlanStepLog } from "./plan-step-log";
import { formatDuration, reportStatusLabel, subagentName, subagentRole } from "./labels";

// Tipos de ref que trae el informe (la API devuelve hasta 50 por tipo) → pantalla donde verlos.
const REF_LINKS: Record<string, { label: string; href: string }> = {
  Company: { label: "Empresas", href: "/companies" },
  CompanyTarget: { label: "Empresas", href: "/companies" },
  JobOpportunity: { label: "Ofertas", href: "/opportunities" },
  Application: { label: "Candidaturas", href: "/applications" },
  SearchDefinition: { label: "Búsquedas", href: "/search" },
};

function findingText(f: string | Record<string, unknown>): string {
  if (typeof f === "string") return f;
  return Object.entries(f)
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(" · ");
}

function duration(step: AgentPlanStep): string | null {
  if (!step.startedAt) return null;
  const end = step.finishedAt ? Date.parse(step.finishedAt) : Date.now();
  const ms = end - Date.parse(step.startedAt);
  return Number.isFinite(ms) ? formatDuration(ms) : null;
}

export function PlanStepContent({ step }: { step: AgentPlanStep }) {
  const report = step.report;
  const time = duration(step);
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <StepStatusBadge status={step.status} />
        <span className="font-medium">{subagentName(step.subagentType)}</span>
      </div>
      {subagentRole[step.subagentType] && <p className="text-xs text-muted-foreground">{subagentRole[step.subagentType]}</p>}

      {step.instructions && (
        <section aria-labelledby={`step-${step.order}-ins`}>
          <h3 id={`step-${step.order}-ins`} className="text-xs font-medium text-muted-foreground">
            Instrucciones
          </h3>
          <p className="mt-1 whitespace-pre-wrap rounded-md bg-muted/50 p-2 text-xs">{step.instructions}</p>
        </section>
      )}

      <PlanStepLog step={step} />

      <section aria-labelledby={`step-${step.order}-rep`} className="space-y-2">
        <h3 id={`step-${step.order}-rep`} className="text-xs font-medium text-muted-foreground">
          Informe{report?.status ? ` · ${reportStatusLabel[report.status] ?? report.status}` : ""}
        </h3>
        {!report ? (
          <p className="text-xs text-muted-foreground">Todavía no hay informe de este paso.</p>
        ) : (
          <>
            {report.summary && <p>{report.summary}</p>}
            {report.findings.length > 0 && (
              <ul aria-label="Hallazgos" className="space-y-1">
                {report.findings.map((f, i) => (
                  <li key={i}>
                    <ToolStep label={findingText(f)} done isError={false} />
                  </li>
                ))}
              </ul>
            )}
            {Object.entries(report.refs).some(([, ids]) => ids.length > 0) && (
              <ul aria-label="Elementos relacionados" className="space-y-1 text-xs">
                {Object.entries(report.refs)
                  .filter(([, ids]) => ids.length > 0)
                  .map(([type, ids]) => {
                    const link = REF_LINKS[type];
                    return (
                      <li key={type}>
                        {link ? (
                          <Link href={link.href} className="underline underline-offset-4">
                            Ver en {link.label}
                          </Link>
                        ) : (
                          <span>{type}</span>
                        )}{" "}
                        <span className="text-muted-foreground">
                          ({ids.length} {ids.length === 1 ? "elemento" : "elementos"})
                        </span>
                      </li>
                    );
                  })}
              </ul>
            )}
            {report.outOfScope.length > 0 && (
              <div className="rounded-md border border-dashed p-2 text-xs">
                <p className="font-medium">Generó una propuesta pendiente de tu aprobación</p>
                <p className="text-muted-foreground">Quedó fuera de lo que contemplaba el plan; no se ha hecho nada hasta que la decidas.</p>
                <ul className="mt-1 space-y-1">
                  {report.outOfScope.map((o, i) => (
                    <li key={i}>
                      <code>{o.tool}</code> — {o.reason}
                      {o.params && <span className="block break-all text-muted-foreground">{o.params}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </section>

      <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        <span>
          {step.claudeCalls} {step.claudeCalls === 1 ? "llamada" : "llamadas"} a Claude
        </span>
        <span>{step.tokensUsed.toLocaleString("es-ES")} tokens</span>
        {time && <span>{time}</span>}
      </p>

      {step.error && (
        <p role="alert" className="rounded-md bg-destructive/10 p-2 text-xs text-destructive">
          {step.error}
        </p>
      )}
    </div>
  );
}

export function PlanStepDialog({
  step,
  open,
  onOpenChange,
}: {
  step: AgentPlanStep | null;
  open: boolean;
  onOpenChange: (open: boolean, event?: unknown) => void;
}) {
  return (
    <Dialog open={open && step !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        {step && (
          <>
            <DialogHeader>
              <DialogTitle>{step.title}</DialogTitle>
              <DialogDescription>
                Paso {step.order} · Ola {step.wave}
              </DialogDescription>
            </DialogHeader>
            <PlanStepContent step={step} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
