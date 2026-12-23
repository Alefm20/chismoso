"use client"

import { Reveal } from "@/components/ui/reveal"
import { ScrollAnimation } from "@/components/ui/scroll-animation"
import { useListView } from "@/hooks/use-list-view"

/**
 * Per-row wrapper for an admin listing item: staggered mount reveal in card
 * view, symmetric scroll reveal/hide in list view. Pair with `ListingGrid`.
 */
export function ListingItem({ index, children }: { index: number; children: React.ReactNode }) {
  const [view] = useListView()

  if (view === "list") {
    return <ScrollAnimation>{children}</ScrollAnimation>
  }

  return (
    <Reveal scroll delay={index * 0.05} fill>
      {children}
    </Reveal>
  )
}
