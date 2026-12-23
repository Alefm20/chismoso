"use client";

import { useCallback, useState } from "react";
import type { ProposalBlockData } from "@/lib/api/assistant-types";
import { PdfPreview } from "./pdf-preview";
import { ProposalCard } from "./proposal-card";
import { ResumeVersionReview } from "./resume-version-review";

// Propuesta de versión del CV: no se puede confirmar sin la revisión cargada.
export function ResumeVersionBlock({
  proposal,
  onChange,
}: {
  proposal: ProposalBlockData;
  onChange?: (patch: Record<string, unknown>) => void;
}) {
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);
  return (
    <>
      <li className="space-y-2">
        <PdfPreview src={`/api/assistant/proposals/${proposal.id}/preview`} title="Vista previa del CV propuesto" />
        <ResumeVersionReview proposalId={proposal.id} onReady={onReady} />
      </li>
      <ProposalCard proposal={proposal} onChange={onChange} confirmDisabled={!ready} />
    </>
  );
}
