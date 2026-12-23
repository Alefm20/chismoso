"use client";

import { useState } from "react";
import { AlertCircle, Check, ChevronRight, Loader2, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";

// Una herramienta del asistente: en marcha, hecha o fallida.
export function ToolStep({ label, done, isError }: { label: string; done: boolean; isError: boolean }) {
  return (
    <p className="flex items-center gap-2 text-xs text-muted-foreground">
      {done ? (
        isError ? <AlertCircle className="size-3.5 text-destructive" /> : <Check className="size-3.5" />
      ) : (
        <Wrench className="size-3.5 animate-pulse" />
      )}
      {label}
      {!done && "…"}
      {isError && " (falló)"}
    </p>
  );
}

export interface ToolStepData {
  id: string;
  label: string;
  done: boolean;
  isError: boolean;
}

// Herramientas seguidas en un solo bloque plegable: el resumen y, al abrirlo, cada paso.
export function ToolGroup({ steps }: { steps: ToolStepData[] }) {
  const [open, setOpen] = useState(false);
  const pending = steps.find((s) => !s.done);
  const failed = steps.filter((s) => s.isError).length;
  const n = steps.length;
  const summary = pending
    ? `${pending.label}…`
    : `Usó ${n} ${n === 1 ? "herramienta" : "herramientas"}${failed ? ` · ${failed} con error` : ""}`;
  return (
    <div className="ml-10 text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 rounded-md py-0.5 pr-1.5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        {pending ? (
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
        ) : failed ? (
          <AlertCircle className="size-3.5 text-destructive" aria-hidden />
        ) : (
          <Check className="size-3.5" aria-hidden />
        )}
        <span>{summary}</span>
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} aria-hidden />
      </button>
      {open && (
        <div className="mt-1 space-y-1 border-l border-border pl-3">
          {steps.map((s) => (
            <ToolStep key={s.id} label={s.label} done={s.done} isError={s.isError} />
          ))}
        </div>
      )}
    </div>
  );
}
