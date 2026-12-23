"use client";

import Link from "next/link";
import { Brain, Check, Loader2, X } from "lucide-react";
import { usePermissions } from "@/components/ds/permissions/permissions";
import { Button } from "@/components/ui/button";
import { TYPE_LABELS } from "@/components/app/agent/brain/labels";
import type { AssistantKnowledgeCard } from "@/lib/api/assistant-types";
import { useKnowledgeDecision } from "../state/hooks";

// S7 · Propuesta del agente a la memoria (RULE-016): queda pendiente hasta
// que la persona la guarda o la descarta aquí o en el Cerebro.
export function KnowledgeCard({
  card,
  itemId,
  index,
}: {
  card: AssistantKnowledgeCard;
  itemId: string;
  index: number;
}) {
  const { pending, decide } = useKnowledgeDecision(card, itemId, index);
  const { can } = usePermissions();
  const canDecide = can("cerebro.editar");
  const open = card.status === "PENDING" || card.status === "INFERRED";

  return (
    <li className="rounded-lg border border-dashed border-border p-3 text-sm">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Brain className="size-3.5" aria-hidden />
        {TYPE_LABELS[card.type] ?? card.type} · {canDecide ? "¿Lo guardo en la memoria?" : "Propuesto para la memoria"}
      </p>
      <p className="mt-1 font-medium">{card.label}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {open && !canDecide ? (
          <span className="text-xs text-muted-foreground">
            Espera a quien cuida la memoria. Mientras, solo lo usa tu asistente.
          </span>
        ) : open ? (
          <>
            <Button
              type="button"
              size="xs"
              onClick={() => decide("CONFIRM")}
              disabled={pending}
            >
              {pending ? <Loader2 className="animate-spin" /> : <Check />}{" "}
              Guardar
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => decide("REJECT")}
              disabled={pending}
            >
              <X /> Descartar
            </Button>
            <span className="text-xs text-muted-foreground">
              Pendiente: no se usa como hecho hasta que lo confirmes.
            </span>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">
            {card.status === "CONFIRMED"
              ? "En la memoria"
              : card.status === "REJECTED"
                ? "Descartado"
                : "Ya decidido"}
          </span>
        )}
        {can("cerebro.ver") && <Link
          href="/agent"
          className="ml-auto text-xs font-medium text-primary underline-offset-4 hover:underline"
        >
          Ver en el Cerebro
        </Link>}
      </div>
    </li>
  );
}
