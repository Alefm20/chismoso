"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Loader2, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ProposalBlockData } from "@/lib/api/assistant-types";
import { confirmProposal, rejectProposal } from "@/server-actions/assistant";

// Acción que el asistente propone y solo la persona ejecuta. Reutilizable: no
// depende del chat; avisa del cambio de estado con `onChange`.
export function ProposalCard({
  proposal,
  onChange,
}: {
  proposal: ProposalBlockData;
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
        // La pantalla muestra el cambio sin recargar.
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
        {destructive
          ? "El asistente propone borrar — no se puede deshacer"
          : "El asistente propone un cambio — lo decides tú"}
      </p>
      <p className="mt-1 font-medium">{proposal.summary}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {open ? (
          <>
            <Button
              type="button"
              size="xs"
              variant={destructive ? "destructive" : "default"}
              onClick={() => decide("CONFIRM")}
              disabled={pending}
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
