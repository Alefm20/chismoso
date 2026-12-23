import { ArrowUpRight } from "lucide-react";
import { abilitiesOf, type AssistantScopeInfo, type AssistantSuggestion } from "@/lib/api/assistant-types";

const list = new Intl.ListFormat("es", { type: "conjunction" });

/** Qué puede hacer el asistente en esta pantalla para esta persona (GET /assistant/scopes). */
export function ScopeAbilities({ scope }: { scope: Pick<AssistantScopeInfo, "label" | "tools"> }) {
  const abilities = abilitiesOf(scope.tools);
  if (abilities.length === 0) return null;
  return <>{`En «${scope.label}» puedo ${list.format(abilities)}.`}</>;
}

// Ejemplos en tarjetas: quien las usa decide si rellenan el cuadro o envían.
export function SuggestionCards({ suggestions, onPick, className }: {
  suggestions: readonly AssistantSuggestion[];
  onPick: (suggestion: AssistantSuggestion) => void;
  className?: string;
}) {
  return (
    <ul className={className ?? "grid w-full gap-2"} aria-label="Ejemplos">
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
