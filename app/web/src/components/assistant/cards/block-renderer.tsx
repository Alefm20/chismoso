"use client";

import { asPlanBlock, asProposal, type AssistantBlock } from "@/lib/api/assistant-types";
import { PlanCard } from "./plan-card";
import { ProposalCard } from "./proposal-card";

// Registro de bloques del chat: `kind` → componente. Un tipo desconocido (o
// con datos inválidos) no se pinta. Cada bloque nuevo (una tabla,
// una página web…) se añade aquí y sirve igual al widget y a la página
// completa del chat.
export function BlockRenderer({
  block,
  onChange,
}: {
  block: AssistantBlock;
  onChange?: (patch: Record<string, unknown>) => void;
}) {
  switch (block.kind) {
    case "proposal": {
      const proposal = asProposal(block.data);
      return proposal ? (
        <ProposalCard proposal={proposal} onChange={onChange} />
      ) : null;
    }
    case "plan": {
      const plan = asPlanBlock(block.data);
      return plan ? <PlanCard key={plan.planId} block={plan} onChange={onChange} /> : null;
    }
    default:
      return null;
  }
}
