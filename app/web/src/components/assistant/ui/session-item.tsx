"use client";

import { AlertCircle, MoreHorizontal, Trash2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { AssistantSessionSummary } from "@/lib/api/assistant-types";

// Una conversación del historial: una línea, y «⋯» con Eliminar (que abre el modal).
export function SessionItem({ session: s, active, busy, loadDisabled, onOpen, onAskDelete }: {
  session: AssistantSessionSummary;
  active: boolean;
  busy: boolean;
  loadDisabled: boolean;
  onOpen: () => void;
  onAskDelete: () => void;
}) {
  const when = new Date(s.updatedAt).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" });
  return (
    <li
      className={cn(
        "group/session relative flex min-w-0 items-center rounded-lg text-sm transition-colors hover:bg-muted",
        active && "bg-muted font-medium",
      )}
    >
      <button
        type="button"
        disabled={loadDisabled}
        onClick={onOpen}
        aria-current={active || undefined}
        title={when}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg py-2 pr-9 pl-3 text-left focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
      >
        <span className="truncate">{s.title}</span>
        {busy && <span role="img" className="size-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" aria-label="En curso" />}
        {s.status === "ERROR" && <AlertCircle role="img" className="size-3.5 shrink-0 text-destructive" aria-label="Con error" />}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Opciones de «${s.title}»`}
          className="absolute right-1 flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-100 hover:bg-background hover:text-foreground focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring data-popup-open:opacity-100 sm:opacity-0 sm:group-hover/session:opacity-100 sm:group-focus-within/session:opacity-100"
        >
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-40" finalFocus={false}>
          <DropdownMenuItem
            variant="destructive"
            disabled={busy}
            onClick={onAskDelete}
            title={busy ? "Detén la conversación antes de eliminarla" : undefined}
          >
            <Trash2 /> Eliminar
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
