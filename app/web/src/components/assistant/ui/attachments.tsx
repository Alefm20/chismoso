"use client";

import { useRef } from "react";
import { FileText, ImageIcon, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/button";

// Adjuntos del chat. Reutilizable: sirve al widget y a la página completa.
export const ACCEPTED = ".jpg,.jpeg,.png,.pdf,.txt,.md";

export interface SentAttachment {
  name: string;
}

const isImage = (name: string) => /\.(jpe?g|png)$/i.test(name);

export function AttachButton({ onPick, disabled }: { onPick: (files: File[]) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        multiple
        accept={ACCEPTED}
        className="hidden"
        data-testid="attach-input"
        onChange={(e) => {
          onPick(Array.from(e.target.files ?? []));
          // Para poder elegir otra vez el mismo archivo.
          e.target.value = "";
        }}
      />
      <Button type="button" variant="ghost" size="icon" aria-label="Adjuntar archivo" disabled={disabled} onClick={() => ref.current?.click()}>
        <Paperclip />
      </Button>
    </>
  );
}

export function AttachmentChips({ names, onRemove }: { names: string[]; onRemove?: (index: number) => void }) {
  if (names.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Archivos adjuntos">
      {names.map((name, i) => (
        <li key={`${name}-${i}`} className="flex max-w-full items-center gap-1 rounded-md border border-border bg-muted px-2 py-1 text-xs text-foreground">
          {isImage(name) ? <ImageIcon className="size-3.5 shrink-0" aria-hidden /> : <FileText className="size-3.5 shrink-0" aria-hidden />}
          <span className="truncate">{name}</span>
          {onRemove && (
            <button type="button" aria-label={`Quitar ${name}`} onClick={() => onRemove(i)} className="-m-1 rounded p-1 hover:bg-background/60 focus-visible:outline-2 focus-visible:outline-ring">
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
