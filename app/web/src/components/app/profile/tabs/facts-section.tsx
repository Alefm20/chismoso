"use client"

import { ListingGrid } from "@/components/ui/listing-grid"
import { ListingItem } from "@/components/ui/listing-item"
import { Reveal } from "@/components/ui/reveal"
import { ViewToggleButton } from "@/components/ui/view-toggle-button"
import { useListView } from "@/hooks/use-list-view"
import type { ProfessionalFact } from "@/lib/api/profile-types"
import { CreateFactDialog } from "../create-fact-dialog"
import { FactCard } from "../fact-card"

export function FactsSection({
  facts,
  hasResume,
}: {
  facts: ProfessionalFact[]
  hasResume: boolean
}) {
  const [view] = useListView()

  return (
    <Reveal className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium">Hechos ({facts.length})</h2>
        <div className="flex items-center gap-2">
          <ViewToggleButton />
          <CreateFactDialog disabled={!hasResume} />
        </div>
      </div>

      {!hasResume ? (
        <p className="text-sm text-muted-foreground">Sube un CV antes de añadir hechos.</p>
      ) : facts.length === 0 ? (
        <p className="text-sm text-muted-foreground">Todavía no hay hechos registrados.</p>
      ) : (
        <ListingGrid>
          {facts.map((fact, index) => (
            <ListingItem key={fact.id} index={index}>
              <FactCard fact={fact} view={view} />
            </ListingItem>
          ))}
        </ListingGrid>
      )}
    </Reveal>
  )
}
