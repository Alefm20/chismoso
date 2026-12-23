"use client";

import { asPlanBlock, asProposal, type AssistantBlock } from "@/lib/api/assistant-types";
import { CompetitorCard } from "./competitor-card";
import { asCompetitor, asPriceChange, asProduct } from "./market-blocks";
import { PlanCard } from "./plan-card";
import { PriceChangeCard } from "./price-change-card";
import { ProductCard } from "./product-card";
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
    case "competitor": {
      const competitor = asCompetitor(block.data);
      return competitor ? <CompetitorCard competitor={competitor} /> : null;
    }
    case "product": {
      const product = asProduct(block.data);
      return product ? <ProductCard product={product} /> : null;
    }
    case "price-change": {
      const change = asPriceChange(block.data);
      return change ? <PriceChangeCard change={change} /> : null;
    }
    default:
      return null;
  }
}
