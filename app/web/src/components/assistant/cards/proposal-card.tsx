"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Loader2, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ProposalBlockData } from "@/lib/api/assistant-types";
import { confirmProposal, rejectProposal } from "@/server-actions/assistant";

// S4: el correo a un prospecto llega con el texto exacto en el resumen (lo calcula la API
// desde el borrador): «aviso\nPara: x\nAsunto: y\n\ncuerpo». Se parte para enseñarlo tal cual.
export function parseOutreachEmail(summary: string) {
  // El aviso tiene forma fija (empresa entre «» sin saltos); si no casa, se pinta el resumen sin partir.
  const m = /^(Enviar este correo a «[^«»\n]*»\. [^\n]*)\nPara: ([^\n]*)\nAsunto: ([^\n]*)\n\n([\s\S]*)$/.exec(summary);
  return m ? { note: m[1], to: m[2], subject: m[3], body: m[4] } : null;
}

// Acción que el asistente propone y solo la persona ejecuta. Reutilizable: no
// depende del chat; avisa del cambio de estado con `onChange`.
export function ProposalCard({
  proposal,
  onChange,
  confirmDisabled = false,
}: {
  proposal: ProposalBlockData;
  /** Cuando lo que hay que revisar aún no se ha podido ver. */
  confirmDisabled?: boolean;
  onChange?: (patch: Pick<ProposalBlockData, "status" | "error">) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [local, setLocal] = useState<
    Pick<ProposalBlockData, "status" | "error">
  >({ status: proposal.status, error: proposal.error });
  const destructive = proposal.risk === "destructive";
  const open = local.status === "PENDING";

  function apply(next: Pick<ProposalBlockData, "status" | "error">) {
    setLocal(next);
    onChange?.(next);
  }

  function decide(decision: "CONFIRM" | "REJECT") {
    startTransition(async () => {
      const result =
        decision === "CONFIRM"
          ? await confirmProposal(proposal.id)
          : await rejectProposal(proposal.id);
      if (result.error !== null) {
        toast.error(`No se pudo completar: ${result.error}`);
        return;
      }
      apply({ status: result.data.status, error: result.data.error });
      if (result.data.status === "CONFIRMED") {
        toast.success("Hecho");
        // Perfil (u otra pantalla) muestra el cambio sin recargar.
        router.refresh();
      } else if (result.data.status === "FAILED") {
        toast.error(result.data.error ?? "No se pudo ejecutar");
      }
    });
  }

  const finished: Record<string, string> = {
    CONFIRMED: "Hecho",
    REJECTED: "Rechazada",
    EXPIRED: "Caducó: pídeselo de nuevo al asistente",
    FAILED: local.error ? `No se pudo: ${local.error}` : "No se pudo ejecutar",
  };

  const email = proposal.tool === "outreach_email" ? parseOutreachEmail(proposal.summary) : null;
  const reviewPath = proposal.tool === "application_email" ? (/\/applications\/[0-9a-f-]{36}/i.exec(proposal.summary)?.[0] ?? null) : null;
  return (
    <li
      className={cn(
        "rounded-lg border p-3 text-sm",
        destructive ? "border-destructive/50" : "border-dashed border-border",
      )}
    >
      <p
        className={cn(
          "flex items-center gap-1.5 text-xs",
          destructive ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {destructive ? (
          <AlertTriangle className="size-3.5" aria-hidden />
        ) : (
          <ShieldCheck className="size-3.5" aria-hidden />
        )}
        {proposal.tool === "discard_email_draft"
          ? "El asistente propone descartar un borrador — no se enviará"
          : destructive
            ? "El asistente propone borrar — no se puede deshacer"
            : "El asistente propone un cambio — lo decides tú"}
      </p>
      {email ? (
        <div className="mt-1 space-y-2">
          <p className="font-medium">{email.note}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs">
            <dt className="text-muted-foreground">Para</dt>
            <dd className="break-all">{email.to}</dd>
            <dt className="text-muted-foreground">Asunto</dt>
            <dd>{email.subject}</dd>
          </dl>
          <p
            data-testid="outreach-body"
            className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted/50 p-2 text-xs"
          >
            {email.body}
          </p>
        </div>
      ) : (
        <p className="mt-1 font-medium">{proposal.summary}</p>
      )}
      {reviewPath && (
        <Link href={reviewPath} className="mt-1 inline-block text-xs underline underline-offset-4">
          Revisar y aprobar la vista previa del correo
        </Link>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {open ? (
          <>
            <Button
              type="button"
              size="xs"
              variant={destructive ? "destructive" : "default"}
              onClick={() => decide("CONFIRM")}
              disabled={pending || confirmDisabled}
            >
              {pending ? <Loader2 className="animate-spin" /> : <Check />}{" "}
              Confirmar
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => decide("REJECT")}
              disabled={pending}
            >
              <X /> Rechazar
            </Button>
            <span className="text-xs text-muted-foreground">
              No se hace nada hasta que confirmes.
            </span>
          </>
        ) : (
          <span
            role="status"
            className={cn(
              "text-xs",
              local.status === "FAILED"
                ? "text-destructive"
                : "text-muted-foreground",
            )}
          >
            {finished[local.status] ?? "Ya decidida"}
          </span>
        )}
      </div>
    </li>
  );
}
