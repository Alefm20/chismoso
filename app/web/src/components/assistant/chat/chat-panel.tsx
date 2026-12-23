"use client";

import { useRef } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { useAssistant } from "../state/assistant-provider";
import { useComposer } from "../state/composer-context";
import { EmptyChatOptions } from "../ui/empty-chat";
import { AccessNote } from "../ui/access-note";
import { DisabledBanner, ErrorNote, ScopeMismatchNote } from "../ui/status-note";
import { ChatComposer } from "./chat-composer";
import { MessageList, SUGGESTIONS } from "./message-list";
import { cn } from "@/lib/utils";
import { topicsFor } from "@/lib/api/assistant-topics";
import type { AssistantSuggestion } from "@/lib/api/assistant-types";
import { useGreeting } from "./greetings";
import { SessionList } from "./session-list";

/**
 * El chat completo sin marco: el mismo en el widget, el panel y la página.
 * `hero` (solo la página): sin mensajes, saludo y cuadro centrados; al primer
 * envío el saludo se desvanece y el cuadro baja al pie.
 * `variant="compact"` (widget y panel): el mismo hero a la medida de 420 px.
 * `sendOnPick` (página y panel): una sugerencia se envía al pulsarla; sin él
 * (widget) solo rellena el cuadro. Si no se puede enviar, queda escrita.
 * Las acciones de los temas nunca se envían solas: siempre rellenan el cuadro.
 */
// Columna de lectura de la página: el scroll ocupa todo el ancho y esto, no.
const PAGE_COLUMN = "mx-auto w-full max-w-3xl";

export function ChatPanel({
  hero = false,
  variant = "page",
  sendOnPick = false,
}: {
  hero?: boolean;
  variant?: "page" | "compact";
  sendOnPick?: boolean;
}) {
  const compact = variant === "compact";
  const a = useAssistant();
  const { fill, draft } = useComposer();
  const reduced = useReducedMotion();
  const empty = a.items.length === 0 && !a.running;
  // Las de la API según la actividad; si no llegan, las fijas del ámbito.
  const fixed = a.pageScope?.suggestions.length ? a.pageScope.suggestions : SUGGESTIONS;
  const suggestions: AssistantSuggestion[] = a.suggestions?.length
    ? a.suggestions
    : fixed.map((text) => ({ label: text, prompt: text }));
  // Un segundo clic mientras sale el primero no envía otra vez.
  const picking = useRef(false);
  const pick = async ({ prompt }: AssistantSuggestion) => {
    if (!sendOnPick) return fill(prompt);
    if (picking.current || a.running) return;
    picking.current = true;
    try {
      if (!(await a.send(prompt))) fill(prompt);
    } finally {
      picking.current = false;
    }
  };
  // Una acción solo se escribe; con la zona desplazada, se vuelve arriba para ver el cuadro.
  const zone = useRef<HTMLDivElement>(null);
  const write = (prompt: string) => {
    fill(prompt);
    if (zone.current) zone.current.scrollTop = 0;
  };
  // Sin la lista de pantallas no se sabe si la de la conversación existe.
  const showMismatch = a.scopeMismatch && a.scopes.length > 0;
  const composerTransition = reduced ? { duration: 0 } : { type: "spring" as const, stiffness: 260, damping: 32 };

  if (a.view === "history") {
    return (
      <>
        {a.enabled === false && <DisabledBanner />}
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <Button type="button" variant="ghost" size="sm" className="mb-1" onClick={a.showChat}>
            ← Volver al chat
          </Button>
          <SessionList />
        </div>
      </>
    );
  }

  if (hero) {
    // Un solo árbol: el saludo sale con AnimatePresence y el cuadro (el mismo
    // nodo) se desplaza del centro al pie con `layout`. Vacío, si no cabe (ventana
    // baja, móvil) se desplaza todo junto: por eso nada de dentro lleva min-h-0.
    return (
      <>
        {a.enabled === false && <DisabledBanner />}
        <motion.div ref={zone} layoutScroll className={cn("flex min-h-0 flex-1 flex-col", empty ? "overflow-y-auto" : "overflow-hidden")}>
          <AnimatePresence mode="wait" initial={false}>
            {empty ? (
              <motion.div
                key="hero"
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, y: -24, transition: { duration: 0.2 } }}
                className={cn(
                  "flex flex-1 flex-col items-center justify-end pt-4 text-center",
                  compact ? "gap-3 px-4 pb-5" : "gap-4 px-4 pb-6",
                )}
              >
                <HeroGreeting compact={compact} />
                <p className={cn("max-w-sm text-muted-foreground", compact ? "text-xs" : "text-sm")}>
                  Tú confirmas cada cambio.
                </p>
              </motion.div>
            ) : (
              <motion.div
                key="messages"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex min-h-0 flex-1 flex-col"
              >
                <MessageList contentClassName={compact ? undefined : PAGE_COLUMN} />
              </motion.div>
            )}
          </AnimatePresence>
          {/* Fuera del hero: también avisa con la conversación aún vacía. */}
          {showMismatch && (
            <div className={compact ? undefined : PAGE_COLUMN}>
              <ScopeMismatchNote
                label={a.scopes.find((s) => s.key === a.sessionScope)?.label ?? null}
                disabled={a.running}
                onNew={a.newChat}
              />
            </div>
          )}
          <motion.div layout="position" transition={composerTransition} className={cn("mx-auto w-full", compact ? "px-3 pb-3" : "max-w-2xl px-4 pb-4")}>
            {/* Con el chat vacío no hay lista de mensajes: el error (p. ej. no se
                pudo crear la conversación) se ve encima del cuadro. */}
            {empty && a.error && <div className="mb-2"><ErrorNote>{a.error}</ErrorNote></div>}
            {a.lost && <div className="mb-2"><AccessNote lost={a.lost} onRetry={a.forgetLost} draft={draft.trim() !== ""} /></div>}
            <ChatComposer bare />
            {!empty && (
              <p className="mt-2 text-center text-[11px] text-muted-foreground">
                El asistente puede equivocarse. No cambia nada sin que una persona lo confirme.
              </p>
            )}
          </motion.div>
          <AnimatePresence initial={false}>
            {empty && (
              <motion.div
                key="suggestions"
                exit={{ opacity: 0 }}
                className={cn("flex flex-1 justify-center pb-4", compact ? "px-3" : "px-4")}
              >
                <EmptyChatOptions
                  topics={topicsFor(a.pageScope?.tools ?? [])}
                  suggestions={suggestions}
                  onSuggestion={(s) => void pick(s)}
                  onAction={write}
                  compact={compact}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </>
    );
  }

  return (
    <>
      {a.enabled === false && <DisabledBanner />}
      <MessageList />
      {showMismatch && (
        <ScopeMismatchNote
          label={a.scopes.find((s) => s.key === a.sessionScope)?.label ?? null}
          disabled={a.running}
          onNew={a.newChat}
        />
      )}
      {a.lost && <div className="px-3 pb-2"><AccessNote lost={a.lost} onRetry={a.forgetLost} draft={draft.trim() !== ""} /></div>}
      <ChatComposer />
    </>
  );
}

// Saludo según la hora y titular variado (ver greetings.ts).
function HeroGreeting({ compact }: { compact: boolean }) {
  const { salutation, headline } = useGreeting(usePathname());
  return (
    <div className="space-y-1">
      <p className={cn("font-semibold text-muted-foreground", compact ? "text-lg" : "text-2xl sm:text-3xl")}>{salutation}</p>
      <h2 className={cn("font-bold tracking-tight", compact ? "text-2xl" : "text-3xl sm:text-4xl")}>{headline}</h2>
    </div>
  );
}
