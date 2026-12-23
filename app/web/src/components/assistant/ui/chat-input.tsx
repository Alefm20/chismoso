"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowUp, Expand, Shrink, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { AttachButton } from "./attachments";

// Cuadro de escritura en tarjeta: el texto arriba y, debajo, adjuntar, lo que
// ponga quien lo usa (`toolbar`, p. ej. el modelo) y enviar o detener.
// Empieza en una línea y crece hasta 4; si no cabe se puede ampliar, hasta donde
// llegue el texto y sin ocupar todo el alto.
export function ChatInput({ value, inputRef, maxLength, disabled, running, onChange, onSubmit, onStop, onPickFiles, onKeyDown, toolbar, above, className }: {
  value: string;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  maxLength: number;
  disabled?: boolean;
  running: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  onPickFiles: (files: File[]) => void;
  /** Antes que Enter: devuelve true si la tecla ya se usó (menú «/»). */
  onKeyDown?: (e: KeyboardEvent) => boolean;
  /** Controles junto a adjuntar (modelo…). */
  toolbar?: ReactNode;
  /** Dentro de la tarjeta, encima del texto (adjuntos, menú «/»). */
  above?: ReactNode;
  className?: string;
}) {
  const ownRef = useRef<HTMLTextAreaElement>(null);
  const ref = inputRef ?? ownRef;
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  // Enviado o borrado: vuelve a pequeño.
  if (expanded && !value) setExpanded(false);

  // Al montarse con texto a medias (cambio de formato), el cursor al final.
  useEffect(() => {
    const el = ref.current;
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [ref]);

  useLayoutEffect(() => {
    const el = ref.current;
    // Ampliado no se mide: el botón de reducir se queda.
    if (el && !expanded) setOverflows(el.scrollHeight > el.clientHeight);
  }, [value, expanded, ref]);

  return (
    <form
      className={cn(
        "rounded-2xl border border-border bg-background/80 shadow-sm backdrop-blur transition-shadow focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30",
        className,
      )}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {above}
      <div className="relative">
        <Textarea
          ref={ref}
          autoFocus
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (onKeyDown?.(e)) return;
            if (e.key === "Escape" && expanded) {
              e.stopPropagation(); // que no cierre el chat
              setExpanded(false);
              return;
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSubmit();
            }
          }}
          maxLength={maxLength}
          rows={1}
          aria-label="Mensaje para el asistente"
          placeholder="Pregunta lo que quieras… (/ para skills)"
          className={cn(
            "min-h-[calc(1lh+1rem+2px)] resize-none overflow-y-auto border-0 bg-transparent px-4 pt-3 shadow-none focus-visible:ring-0 dark:bg-transparent",
            expanded ? "max-h-[min(20rem,45vh)]" : "max-h-[calc(4lh+1rem+2px)]",
            (overflows || expanded) && "pr-10",
          )}
          disabled={disabled}
        />
        {(overflows || expanded) && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="absolute top-2 right-2"
            aria-label={expanded ? "Reducir el cuadro de texto" : "Ampliar el cuadro de texto"}
            title={expanded ? "Reducir" : "Ampliar"}
            onClick={() => {
              setExpanded(!expanded);
              ref.current?.focus();
            }}
          >
            {expanded ? <Shrink /> : <Expand />}
          </Button>
        )}
      </div>
      <div className="flex items-center gap-1 px-2 pb-2">
        <AttachButton disabled={running || disabled} onPick={onPickFiles} />
        <div className="flex min-w-0 flex-1 items-center gap-1">{toolbar}</div>
        {running ? (
          <Button type="button" variant="destructive" size="icon" className="rounded-full" aria-label="Detener" onClick={onStop}>
            <Square className="fill-current" />
          </Button>
        ) : (
          <Button type="submit" size="icon" className="rounded-full" aria-label="Enviar" disabled={!value.trim() || disabled}>
            <ArrowUp />
          </Button>
        )}
      </div>
    </form>
  );
}
