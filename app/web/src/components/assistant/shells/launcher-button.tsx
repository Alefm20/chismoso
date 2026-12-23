"use client";

import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAssistant } from "../state/assistant-provider";
import { useOptionalPlanActivity } from "../state/plan-activity-provider";

// Botón redondo que abre (o cierra) el chat.
export function LauncherButton({ className }: { className?: string }) {
  const a = useAssistant();
  const working = useOptionalPlanActivity()?.running ?? 0;
  const workingText = working === 1 ? "1 subagente trabajando" : `${working} subagentes trabajando`;
  return (
    <>
    <Button
      type="button"
      size="icon-lg"
      onClick={a.toggle}
      aria-label={a.open ? "Cerrar asistente (Ctrl+J)" : "Abrir asistente (Ctrl+J)"}
      aria-expanded={a.open}
      title="Asistente (Ctrl/⌘ + J)"
      className={cn("fixed right-6 bottom-6 z-50 size-12 rounded-full shadow-lg", className)}
    >
      {a.open ? <X className="size-5" /> : <Sparkles className="size-5" />}
      {a.running && !a.open && (
        <span className="absolute -top-0.5 -right-0.5 size-3 animate-pulse rounded-full bg-emerald-500" aria-hidden />
      )}
      {working > 0 && !a.open && (
        <span
          data-testid="launcher-working"
          className="absolute -top-2 right-full mr-2 whitespace-nowrap rounded-full border border-border bg-background px-2 py-0.5 text-xs font-medium text-foreground shadow-sm"
        >
          <span aria-hidden>{working} trabajando</span>
        </span>
      )}
    </Button>
    {/* Anuncio educado: solo cambia cuando cambia el número de subagentes. */}
    <span role="status" aria-live="polite" className="sr-only">
      {working > 0 && !a.open ? workingText : ""}
    </span>
    </>
  );
}
