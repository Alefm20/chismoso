"use client"

import { useRef, useState } from "react"
import type { KnowledgeOverview } from "@/lib/api/knowledge-types"
import { getKnowledgeOverview } from "@/server-actions/knowledge"
import { ErrorState } from "@/components/ds/states/error-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { NodeDetail } from "./node-detail"
import { NodeGraphLazy } from "./node-graph-lazy"
import { NodeExplorer } from "./node-explorer"
import { OverviewPanel } from "./overview-panel"
import { Reveal } from "@/components/ui/reveal"

interface BrainTabProps {
  overview: KnowledgeOverview | null
  error: string | null
  /** Estado HTTP del fallo; 403 = falta cerebro.ver. */
  status?: number
}

export function BrainTab({ overview: initialOverview, error: initialError, status }: BrainTabProps) {
  const [overview, setOverview] = useState(initialOverview)
  const [error, setError] = useState(initialError)
  const [retrying, setRetrying] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const detailRef = useRef<HTMLDivElement>(null)

  function openNode(id: string) {
    setSelectedId(id)
    // En móvil la ficha va debajo de la lista: se lleva el foco a ella.
    requestAnimationFrame(() => detailRef.current?.focus({ preventScroll: false }))
  }

  async function refreshAll() {
    setRefreshKey((k) => k + 1)
    const result = await getKnowledgeOverview()
    setError(result.error)
    if (result.error === null) setOverview(result.data)
  }

  if (!overview && status === 403) {
    return <NoPermission title="No tienes permiso para ver la memoria de la empresa" action={null} />
  }
  if (!overview) {
    return (
      <ErrorState
        title="No se pudo cargar la memoria de la empresa"
        description={error ?? undefined}
        retrying={retrying}
        onRetry={() => {
          setRetrying(true)
          void refreshAll().finally(() => setRetrying(false))
        }}
      />
    )
  }

  return (
    <div className="space-y-6">
      <OverviewPanel overview={overview} onOpenNode={openNode} onRebuilt={refreshAll} />

      {/* El explorador entra después del resumen (sus KPIs, tarjetas y filas). */}
      <div className="space-y-2">
        <Reveal delay={0.6}>
          <h2 className="text-lg font-semibold">Buscar en la memoria</h2>
        </Reveal>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Reveal delay={0.66} fill>
            <NodeExplorer selectedId={selectedId} onSelect={openNode} refreshKey={refreshKey} types={overview.byType.map((t) => t.type)} />
          </Reveal>
          <Reveal delay={0.72} fill>
            <div
              ref={detailRef}
              tabIndex={-1}
              aria-label="Ficha del dato"
              role="region"
              className="rounded-lg border border-border p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {selectedId ? (
                <Tabs defaultValue="detail">
                  <TabsList aria-label="Vista del dato">
                    <TabsTrigger value="detail">Ficha</TabsTrigger>
                    <TabsTrigger value="graph">Relaciones</TabsTrigger>
                  </TabsList>
                  <TabsContent value="detail">
                    <NodeDetail
                      nodeId={selectedId}
                      onNavigate={openNode}
                      refreshKey={refreshKey}
                      onChanged={refreshAll}
                    />
                  </TabsContent>
                  <TabsContent value="graph">
                    <NodeGraphLazy key={refreshKey} nodeId={selectedId} onSelect={openNode} />
                  </TabsContent>
                </Tabs>
              ) : (
                <NodeDetail
                  nodeId={null}
                  onNavigate={openNode}
                  refreshKey={refreshKey}
                  onChanged={refreshAll}
                />
              )}
            </div>
          </Reveal>
        </div>
      </div>
    </div>
  )
}
