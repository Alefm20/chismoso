"use client";

import { useState } from "react";
import { FileText, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { asProposal } from "@/lib/api/assistant-types";
import { PdfPreview } from "../cards/pdf-preview";
import { useAssistant } from "../state/assistant-provider";
import type { ChatItem } from "../state/stream";

/** La última versión de CV propuesta en la conversación, si la hay. */
export function latestResumeProposal(items: ChatItem[]): string | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind !== "block" || item.block.kind !== "resume-preview") continue;
    const id = asProposal(item.block.data)?.id;
    if (id && /^[0-9a-f-]{36}$/i.test(id)) return id;
  }
  return null;
}

// Vista grande del CV junto a la conversación (solo si cabe).
export function ResumePane() {
  const id = latestResumeProposal(useAssistant().items);
  // Se recuerda cuál se cerró: una versión nueva vuelve a abrirse.
  const [closed, setClosed] = useState<string | null>(null);
  if (!id) return null;
  if (closed === id) {
    return (
      <div className="hidden border-l border-border p-2 xl:block">
        <Button type="button" variant="outline" size="sm" onClick={() => setClosed(null)}>
          <FileText /> Ver CV
        </Button>
      </div>
    );
  }
  return (
    <aside aria-label="CV propuesto" className="hidden w-[44%] max-w-3xl min-w-0 flex-col gap-2 border-l border-border p-3 xl:flex">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">CV propuesto</h2>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Cerrar vista del CV" onClick={() => setClosed(id)}>
          <X />
        </Button>
      </div>
      <PdfPreview src={`/api/assistant/proposals/${id}/preview`} title="CV propuesto en grande" large />
    </aside>
  );
}
