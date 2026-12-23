"use client"

import { cn } from "cn"
import { useListView } from "@/hooks/use-list-view"

/**
 * Outer container for an admin listing: a responsive card grid, or a
 * single column of rows when the list view is active. Pair with
 * `ListingItem` for the per-row reveal/scroll animation.
 */
export function ListingGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  const [view] = useListView()

  return (
    <div className="@container">
      <div
        className={cn(
          view === "list"
            ? "flex flex-col gap-2"
            : "grid grid-cols-2 gap-4 @sm:grid-cols-3 @lg:grid-cols-4 @2xl:grid-cols-5 @5xl:grid-cols-6",
          className
        )}
      >
        {children}
      </div>
    </div>
  )
}
