"use client"

import { AnimatePresence, motion } from "motion/react"
import { LayoutGridIcon, ListIcon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import type { ListView } from "@/hooks/use-list-view"

/**
 * Toggles between the "card" and "list" view of an admin listing page, with
 * an animated icon morph (LayoutGrid <-> List) via motion.
 */
export function ViewToggle({
  view,
  onViewChange,
  className,
}: {
  view: ListView
  onViewChange: (view: ListView) => void
  className?: string
}) {
  const next = view === "card" ? "list" : "card"

  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className={cn("relative overflow-hidden", className)}
      aria-label={view === "card" ? "Ver como lista" : "Ver como cuadrícula"}
      onClick={() => onViewChange(next)}
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={view}
          initial={{ opacity: 0, rotate: -90, scale: 0.6 }}
          animate={{ opacity: 1, rotate: 0, scale: 1 }}
          exit={{ opacity: 0, rotate: 90, scale: 0.6 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          className="flex items-center justify-center"
        >
          {view === "card" ? <LayoutGridIcon /> : <ListIcon />}
        </motion.span>
      </AnimatePresence>
    </Button>
  )
}
