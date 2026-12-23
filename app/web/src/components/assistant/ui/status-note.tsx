import { AlertCircle, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

// Mientras llega la respuesta: tres puntos que laten junto al icono del asistente.
export function ThinkingNote() {
  return (
    <div role="status" className="flex items-center gap-3 text-sm text-muted-foreground">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden>
        <Sparkles className="size-4 animate-pulse" />
      </span>
      <span className="sr-only">Pensando…</span>
      <span className="flex gap-1" aria-hidden>
        {[0, 150, 300].map((d) => (
          <span key={d} className="size-1.5 animate-bounce rounded-full bg-muted-foreground/60" style={{ animationDelay: `${d}ms` }} />
        ))}
      </span>
    </div>
  );
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 p-2 text-sm text-destructive">
      <AlertCircle className="mt-0.5 size-4 shrink-0" /> {children}
    </p>
  );
}

export function SystemNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="text-center text-xs text-muted-foreground italic">{children}</p>
  );
}

export function DisabledBanner() {
  return (
    <p role="alert" className="flex items-center gap-2 border-b border-border bg-muted px-4 py-2 text-xs">
      <AlertCircle className="size-4 shrink-0 text-destructive" />
      El asistente no está disponible ahora mismo. Inténtalo más tarde.
    </p>
  );
}

/** `label` null: la pantalla de la conversación ya no existe y la API solo le deja consultar. */
export function ScopeMismatchNote({ label, disabled, onNew }: { label: string | null; disabled?: boolean; onNew: () => void }) {
  return (
    <p className="flex items-center gap-2 border-t border-border bg-muted px-3 py-2 text-xs">
      <span className="min-w-0 flex-1">
        {label === null
          ? "Esta conversación es de una pantalla que ya no existe: aquí solo puedes consultar la memoria y los planes."
          : `Esta conversación es de «${label}» y conserva sus herramientas. Para las de esta pantalla, abre una nueva.`}
      </span>
      <Button type="button" size="xs" variant="outline" disabled={disabled} onClick={onNew}>Nueva aquí</Button>
    </p>
  );
}
