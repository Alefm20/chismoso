import type { ProposalBlockData } from "@/lib/api/assistant-types"
import { ProposalCard } from "@/components/assistant/cards/proposal-card"

// Acciones que el agente (o el chat) propone y solo tú confirmas (AC11): caducan
// a las 24 h y se confirman una sola vez.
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
          <ul key={p.id}>
            <ProposalCard proposal={p} />
          </ul>
        ))}
      </div>
    </section>
  )
}

export function PendingApprovalsList({ proposals }: { proposals: ProposalBlockData[] }) {
  if (proposals.length === 0) {
    return <p className="text-sm text-muted-foreground">No hay acciones esperando revisión.</p>
  }
  return <ProposalsSection proposals={proposals} />
}
