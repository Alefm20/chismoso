"use client"

import { ViewToggle } from "@/components/ui/view-toggle"
import { useListView } from "@/hooks/use-list-view"

/**
 * Self-contained `ViewToggle`: reads and writes the shared list-view
 * preference itself, so Server Component pages can render it directly
 * without threading client state across the boundary.
 */
export function ViewToggleButton({ className }: { className?: string }) {
  const [view, setView] = useListView()
  return <ViewToggle view={view} onViewChange={setView} className={className} />
}
