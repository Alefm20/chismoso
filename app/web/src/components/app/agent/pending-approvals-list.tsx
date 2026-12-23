import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { OutreachDraft } from "@/lib/api/communication-types"
import { Reveal } from "@/components/ui/reveal"
import type { ProposalBlockData } from "@/lib/api/assistant-types"
import { ProposalCard } from "@/components/assistant/cards/proposal-card"

// Filas escalonadas; el retardo se topa para que listas largas no tarden.
const rowDelay = (i: number) => Math.min(i, 12) * 0.03

function targetLabel(draft: OutreachDraft) {
  if (draft.jobOpportunity) {
    return `${draft.jobOpportunity.title} · ${draft.jobOpportunity.company.name}`
  }
  if (draft.companyTarget) {
    return draft.companyTarget.company.name
  }
  return "—"
}

// Acciones que el agente (o el chat) propone y solo tú confirmas (AC11): caducan
// a las 24 h y se confirman una sola vez. Los CV se revisan antes en el asistente.
function ProposalsSection({ proposals }: { proposals: ProposalBlockData[] }) {
  return (
    <section aria-labelledby="pending-proposals-title" className="space-y-2">
      <h3 id="pending-proposals-title" className="text-sm font-medium">
        Acciones propuestas
      </h3>
      <p className="text-xs text-muted-foreground">
        Nada se ejecuta hasta que confirmes. Caducan a las 24 h; con la parada de emergencia activa las que tienen
        efectos no se pueden confirmar.
      </p>
      <div className="space-y-2" aria-label="Acciones propuestas">
        {proposals.map((p) => (
          <div key={p.id} className="space-y-1">
            <ul>
              <ProposalCard proposal={p} confirmDisabled={p.tool === "resume_version"} />
            </ul>
            {p.tool === "resume_version" && (
              <p className="text-xs text-muted-foreground">
                Revisa la versión del CV en el{" "}
                <Link href="/assistant" className="underline underline-offset-2">
                  asistente
                </Link>{" "}
                antes de confirmarla.
              </p>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

export function PendingApprovalsList({
  drafts,
  proposals = [],
}: {
  drafts: OutreachDraft[]
  proposals?: ProposalBlockData[]
}) {
  if (drafts.length === 0 && proposals.length === 0) {
    return <p className="text-sm text-muted-foreground">No hay borradores ni acciones esperando revisión.</p>
  }

  return (
    <div className="space-y-4">
      {proposals.length > 0 && <ProposalsSection proposals={proposals} />}
      {drafts.length > 0 && <DraftsSection drafts={drafts} />}
    </div>
  )
}

function DraftsSection({ drafts }: { drafts: OutreachDraft[] }) {
  return (
    <div className="space-y-2">
      {drafts.map((draft, i) => (
        <Reveal
          key={draft.id}
          delay={rowDelay(i)}
          className="flex items-center justify-between rounded-lg border border-border p-3"
        >
          <div>
            <p className="text-sm font-medium">{draft.subject}</p>
            <p className="text-xs text-muted-foreground">{targetLabel(draft)}</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={draft.status === "REJECTED" ? "destructive" : "outline"}>
              {draft.status === "REJECTED" ? "Rechazado" : "Borrador"}
            </Badge>
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<Link href="/communications" />}
            >
              Revisar en Comunicaciones
            </Button>
          </div>
        </Reveal>
      ))}
    </div>
  )
}
