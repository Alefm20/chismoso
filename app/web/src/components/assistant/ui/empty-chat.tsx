"use client";

import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AssistantTopic } from "@/lib/api/assistant-topics";
import type { AssistantSuggestion } from "@/lib/api/assistant-types";
import { cn } from "@/lib/utils";

// Ejemplos en tarjetas: quien las usa decide si rellenan el cuadro o envían.
export function SuggestionCards({ suggestions, onPick, className, label = "Ejemplos" }: {
  suggestions: readonly AssistantSuggestion[];
  onPick: (suggestion: AssistantSuggestion) => void;
  className?: string;
  label?: string;
}) {
  return (
    <ul className={className ?? "grid w-full gap-2"} aria-label={label}>
      {suggestions.map((s) => (
        <li key={s.prompt} className="flex">
          <button
            type="button"
            onClick={() => onPick(s)}
            className="group/sug flex w-full items-start gap-2 rounded-xl border border-border bg-background/60 px-3 py-2.5 text-left text-xs leading-snug backdrop-blur transition-colors hover:border-primary/40 hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="min-w-0 flex-1">{s.label}</span>
            <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover/sug:text-primary" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Lo que se puede pedir, bajo el cuadro del chat vacío: los temas y, del elegido, sus acciones
 * (sin tema elegido, las sugerencias). Con un solo tema no hay nada que elegir: van las dos cosas.
 * Una sugerencia puede enviarse (`onSuggestion`); una acción solo se escribe en el cuadro (`onAction`).
 */
export function EmptyChatOptions({ topics, suggestions, onSuggestion, onAction, compact }: {
  topics: readonly AssistantTopic[];
  suggestions: readonly AssistantSuggestion[];
  onSuggestion: (suggestion: AssistantSuggestion) => void;
  onAction: (prompt: string) => void;
  compact: boolean;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const only = topics.length === 1 ? topics[0] : null;
  const chosen = only ?? topics.find((t) => t.label === picked) ?? null;
  const grid = cn("grid h-fit w-full gap-2", !compact && "sm:grid-cols-3");
  return (
    <div className={cn("flex h-fit w-full flex-col", compact ? "gap-2.5" : "max-w-2xl gap-3")}>
      {topics.length > 1 && (
        <div role="group" aria-label="Temas" className={cn("flex flex-wrap justify-center", compact ? "gap-1.5" : "gap-2")}>
          {topics.map((t) => (
            <Button
              key={t.label}
              type="button"
              size="sm"
              variant="outline"
              // Elegido: borde y tinte de la marca; el texto blanco sobre naranja no llega a AA en claro.
              className="aria-pressed:border-primary aria-pressed:bg-primary/10 dark:aria-pressed:border-primary dark:aria-pressed:bg-primary/20"
              aria-pressed={t === chosen}
              onClick={() => setPicked(t === chosen ? null : t.label)}
            >
              {t.label}
            </Button>
          ))}
        </div>
      )}
      {(only || !chosen) && <SuggestionCards suggestions={suggestions} onPick={onSuggestion} className={grid} />}
      {only && <p className="text-xs font-medium">{only.label}</p>}
      {chosen && <SuggestionCards suggestions={chosen.actions} onPick={(a) => onAction(a.prompt)} className={grid} label={chosen.label} />}
    </div>
  );
}
