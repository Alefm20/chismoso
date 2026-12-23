"use client"

import Link from "next/link"
import React, { useRef, useState } from "react"
import { motion } from "motion/react"
import { cn } from "@/lib/utils"

/** Minimal shape shared by every lucide-animated icon's ref handle. */
interface AnimatedIconHandle {
  startAnimation?: () => void
  stopAnimation?: () => void
}

interface PillItem {
  label: string
  href: string
  icon: React.ReactElement
  /** Pantalla en preparación: se avisa junto al nombre. */
  soon?: boolean
}

/**
 * A single self-contained rail section: collapsed to icons, and widens on
 * hover or keyboard focus over itself (not the whole rail) to reveal labels,
 * mirroring the `pill` tabs variant's active-indicator animation. Also reports
 * whether it is open so the rail column can grow and push the page content,
 * like the original sidebar did.
 */
export function SidebarPillGroup({
  label,
  items,
  layoutId,
  activeHref,
  onOpenChange,
}: {
  /** Nombre del grupo. */
  label: string
  items: PillItem[]
  layoutId: string
  /** Enlace de la pantalla abierta, si hay. */
  activeHref: string | null
  onOpenChange?: (open: boolean) => void
}) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const open = hovered || focused

  const update = (next: { hovered?: boolean; focused?: boolean }) => {
    const state = { hovered, focused, ...next }
    setHovered(state.hovered)
    setFocused(state.focused)
    onOpenChange?.(state.hovered || state.focused)
  }

  return (
    <div
      role="group"
      aria-label={label}
      className="relative z-20 flex w-fit flex-col items-stretch gap-0.5 self-start rounded-2xl bg-neutral-200 p-1.5 dark:bg-neutral-900"
      data-open={open}
      onMouseEnter={() => update({ hovered: true })}
      onMouseLeave={() => update({ hovered: false })}
      // Solo el foco del teclado: el de un clic lo dejaría abierto al irse el ratón.
      onFocus={(e) => e.target.matches(":focus-visible") && update({ focused: true })}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && update({ focused: false })}
    >
      {items.map((item) => {
        const active = activeHref === item.href
        return (
          <PillLinkItem key={item.href} item={item} active={active} layoutId={layoutId} open={open} />
        )
      })}
    </div>
  )
}

function PillLinkItem({
  item,
  active,
  layoutId,
  open,
}: {
  item: PillItem
  active: boolean
  layoutId: string
  open: boolean
}) {
  const iconRef = useRef<AnimatedIconHandle>(null)
  const icon = React.cloneElement(
    item.icon as React.ReactElement<{ ref?: React.Ref<AnimatedIconHandle> }>,
    { ref: iconRef }
  )

  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      onMouseEnter={() => iconRef.current?.startAnimation?.()}
      onMouseLeave={() => iconRef.current?.stopAnimation?.()}
      className={cn(
        "relative flex items-center rounded-xl text-base font-medium transition-colors",
        active
          ? "text-primary"
          : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white"
      )}
    >
      {active && (
        <motion.span
          layoutId={layoutId}
          className="absolute inset-0 rounded-xl bg-neutral-900 dark:bg-white"
          transition={{ type: "spring", stiffness: 400, damping: 32, mass: 0.8 }}
        />
      )}
      <span className="relative z-10 flex size-9 shrink-0 items-center justify-center">
        {icon}
      </span>
      <motion.span
        animate={{
          width: open ? "auto" : 0,
          opacity: open ? 1 : 0,
          marginLeft: open ? 8 : 0,
          paddingRight: open ? 12 : 0,
        }}
        transition={{ duration: 0.2, ease: "easeInOut" }}
        className="relative z-10 overflow-hidden whitespace-pre"
      >
        {item.label}
        {item.soon && (
          <>
            {" "}
            <span className="ml-1 text-xs font-normal opacity-70">Pronto</span>
          </>
        )}
      </motion.span>
    </Link>
  )
}
