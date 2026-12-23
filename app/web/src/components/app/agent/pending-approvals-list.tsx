"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { ShieldCheck } from "lucide-react"
import { ProposalCard } from "@/components/assistant/cards/proposal-card"
import { fetchPendingProposals } from "@/components/assistant/state/api"
import { PROPOSAL_POLL_MS } from "@/components/assistant/state/use-proposal"
import { AccessNote, type AccessLost } from "@/components/assistant/ui/access-note"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { EmptyState } from "@/components/ui/empty-state"
import type { ProposalView } from "@/lib/api/assistant-types"

const count = (n: number) => (n === 0 ? "No hay propuestas pendientes" : n === 1 ? "1 propuesta pendiente" : `${n} propuestas pendientes`)

/**
 * Propuestas del asistente que esperan una decisión. Quien aprueba ve las de toda la
 * empresa; quien no, las suyas. Pregunta cada poco por todas a la vez. Las que se deciden
 * mientras se mira se quedan en su sitio, con lo que pasó.
 */
export function PendingApprovalsList({ initial }: { initial: ProposalView[] }) {
  const router = useRouter()
  const approves = usePermissions().can("ia.aprobar")
  const [pending, setPending] = useState(initial)
  const [seen, setSeen] = useState(initial)
  const [lost, setLost] = useState<AccessLost | null>(null)
  const ids = useRef(initial.map((p) => p.id).join())

  useEffect(() => {
    if (lost) return
    let live = true
    async function look() {
      if (document.hidden) return
      const res = await fetchPendingProposals()
      if (!live) return
      if (res.error !== null) {
        // Un fallo pasajero no se enseña: se vuelve a preguntar enseguida.
        if (res.status === 401) setLost("session")
        if (res.status === 403) setLost("permission")
        return
      }
      const now = res.data
      const byId = new Map(now.map((p) => [p.id, p]))
      setPending(now)
      setSeen((prev) => {
        const known = new Set(prev.map((p) => p.id))
        return [...now.filter((p) => !known.has(p.id)), ...prev.map((p) => byId.get(p.id) ?? p)]
      })
      const key = now.map((p) => p.id).join()
      // El número de la pestaña lo pone el servidor.
      if (key !== ids.current) router.refresh()
      ids.current = key
    }
    const timer = window.setInterval(look, PROPOSAL_POLL_MS)
    document.addEventListener("visibilitychange", look)
    return () => {
      live = false
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", look)
    }
  }, [lost, router])

  const waiting = new Set(pending.map((p) => p.id))
  return (
    <section aria-labelledby="pending-proposals-title" className="max-w-3xl space-y-3">
      <div className="space-y-1">
        <h2 id="pending-proposals-title" className="text-base font-semibold">
          {approves ? "Esperan tu decisión" : "Tus propuestas pendientes"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {approves
            ? "Lo que el asistente propone hacer, tuyo o de otras personas de tu empresa. No se hace nada hasta que alguien lo confirme. La conversación es privada: aquí solo se ve la propuesta."
            : "Lo que pediste al asistente y tiene que confirmar quien aprueba. Puedes retirarlo mientras espera."}{" "}
          Caducan a las 24 horas.
        </p>
      </div>
      <p data-testid="anuncio" aria-live="polite" className="sr-only">
        {count(pending.length)}
      </p>
      {lost ? (
        <AccessNote lost={lost} onRetry={() => setLost(null)} />
      ) : seen.length === 0 ? (
        <EmptyState icon={<ShieldCheck />} title="No hay nada esperando" description="Cuando el asistente proponga un cambio, aparecerá aquí solo." />
      ) : (
        <ul className="space-y-3" aria-label="Propuestas">
          {seen.map((p) => (
            <ProposalCard key={p.id} proposal={p} watch={false} stale={!waiting.has(p.id)} />
          ))}
        </ul>
      )}
    </section>
  )
}
