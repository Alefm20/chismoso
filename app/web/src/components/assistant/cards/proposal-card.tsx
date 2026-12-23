"use client";

import { useEffect, useRef } from "react";
import { Check, Loader2, RotateCw, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ProposalBlockData, ProposalView } from "@/lib/api/assistant-types";
import { formatZonedDateTime } from "@/lib/date";
import { useProposal } from "../state/use-proposal";
import { useRefreshScreen } from "../state/use-refresh-screen";

const TZ = "America/Havana";
const nameOf = (person: ProposalView["requestedBy"]) => person?.name ?? "otra persona";

/** Qué pasa con la propuesta, en una frase. Es lo que se anuncia al cambiar. */
function stateText({ view, status, problem, requesterGone, decidedHere }: ReturnType<typeof useProposal>): string {
  if (problem === "gone") return "Ya no está pendiente: otra persona la decidió o caducó.";
  if (problem === "session") return "Tu sesión se ha cerrado. Vuelve a entrar para seguir.";
  if (problem === "permission") return "Tus permisos han cambiado: ya no puedes ver esta propuesta.";
  // «Hecho» a secas si se acaba de decidir aquí; si no, quién fue.
  const by = decidedHere || !view?.decidedBy ? null : nameOf(view.decidedBy);
  switch (status) {
    case "CONFIRMED":
      return by ? `Hecho. La confirmó ${by}` : "Hecho";
    case "REJECTED":
      return by ? `Rechazada por ${by}` : "Rechazada";
    case "FAILED":
      return `${view?.error ? `No se pudo hacer: ${view.error}` : "No se pudo hacer"}${by ? `. La confirmó ${by}` : ""}`;
    case "EXPIRED":
      return view && !view.mine ? "Caducó sin que nadie la decidiera." : "Caducó: pídeselo de nuevo al asistente.";
  }
  if (!view) return "Comprobando quién puede confirmarla…";
  if (!view.canConfirm && !view.canReject) return view.mine ? "Caducó: pídeselo de nuevo al asistente." : "Caducó sin que nadie la decidiera.";
  if (requesterGone) return "Quien la pidió ya no tiene acceso a Chismoso: solo se puede rechazar.";
  if (view.canConfirm) return "No se hace nada hasta que confirmes.";
  return view.mine
    ? "Espera a quien aprueba. Aquí verás si la confirma o la rechaza."
    : "Tu rol no incluye esta acción: puedes rechazarla, pero la tiene que confirmar otra persona.";
}

/**
 * Acción que el asistente propone y una persona decide. No conoce la acción: enseña su
 * resumen (que trae los datos), su riesgo y, si los tiene, quién la pidió y cuándo caduca.
 * Con el bloque del chat pide a la API lo que falta; con una `ProposalView` ya lo tiene.
 * `watch`: preguntar cada poco si alguien la decidió. La bandeja ya lo hace por todas y
 * avisa con `stale` de la que ha dejado de estar pendiente.
 */
export function ProposalCard({
  proposal,
  onChange,
  watch = true,
  stale = false,
}: {
  proposal: ProposalBlockData | ProposalView;
  onChange?: (patch: Pick<ProposalBlockData, "status" | "error">) => void;
  watch?: boolean;
  stale?: boolean;
}) {
  const refreshScreen = useRefreshScreen();
  const p = useProposal(proposal, { watch, stale, onDone: refreshScreen });
  const { view, status, busy } = p;
  const statusRef = useRef<HTMLParagraphElement>(null);
  const destructive = proposal.risk === "destructive";
  const open = status === "PENDING" && p.problem === null;
  const canConfirm = open && Boolean(view?.canConfirm) && !p.requesterGone;
  const canReject = open && Boolean(view?.canReject);

  // El botón pulsado desaparece: el foco pasa al resultado.
  useEffect(() => {
    if (p.decidedHere) statusRef.current?.focus();
  }, [p.decidedHere]);

  async function decide(decision: "CONFIRM" | "REJECT") {
    const result = await p.decide(decision);
    if (!result) return;
    onChange?.({ status: result.status, error: result.error });
    if (result.status === "CONFIRMED") {
      toast.success("Hecho");
      // La pantalla muestra el cambio sin recargar.
      refreshScreen();
    }
  }

  return (
    <li className={cn("rounded-lg border bg-background p-3 text-sm", destructive ? "border-destructive/50" : "border-border", open && !destructive && "border-dashed")}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5" aria-hidden />
          El asistente propone
        </span>
        <Badge variant={destructive ? "destructive" : "outline"}>{destructive ? "No se puede deshacer" : "Cambia datos"}</Badge>
      </div>
      <p className="mt-1.5 font-medium break-words whitespace-pre-line">{proposal.summary}</p>
      {view && (
        <p className="mt-1 text-xs text-muted-foreground">
          {[
            !view.mine && `La pidió ${nameOf(view.requestedBy)} el ${formatZonedDateTime(view.createdAt, TZ)}`,
            open && view.expiresAt && `Caduca el ${formatZonedDateTime(view.expiresAt, TZ)} (hora de Cuba)`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {canConfirm && (
          <Button type="button" size="sm" variant={destructive ? "destructive" : "default"} onClick={() => void decide("CONFIRM")} disabled={busy !== null}>
            {busy === "CONFIRM" ? <Loader2 className="animate-spin" /> : <Check />} Confirmar
          </Button>
        )}
        {canReject && (
          <Button type="button" size="sm" variant="outline" onClick={() => void decide("REJECT")} disabled={busy !== null}>
            {busy === "REJECT" ? <Loader2 className="animate-spin" /> : <X />} {view?.mine && !canConfirm ? "Retirar" : "Rechazar"}
          </Button>
        )}
        <p
          ref={statusRef}
          role="status"
          tabIndex={-1}
          className={cn("min-w-40 flex-1 text-xs outline-none", status === "FAILED" ? "text-destructive" : "text-muted-foreground")}
        >
          {stateText(p)}
        </p>
      </div>
      {!view && p.loadError && (
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-destructive">
          {p.loadError}
          <Button type="button" size="xs" variant="outline" onClick={() => void p.reload()}>
            <RotateCw /> Reintentar
          </Button>
        </div>
      )}
      {p.actionError && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {p.actionError}
        </p>
      )}
    </li>
  );
}
