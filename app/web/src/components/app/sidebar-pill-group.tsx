"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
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
 * hover over itself (not the whole rail) to reveal labels, mirroring the
 * `pill` tabs variant's active-indicator animation. Also reports its hover
 * state up so the rail column can grow and push the page content, like the
 * original sidebar did.
 */
export function SidebarPillGroup({
  label,
  items,
  layoutId,
  onHoverChange,
}: {
  /** Nombre del grupo. */
  label: string
  items: PillItem[]
  layoutId: string
  onHoverChange?: (hovered: boolean) => void
}) {
  const pathname = usePathname()
  const [hovered, setHovered] = useState(false)

  const setHoverState = (value: boolean) => {
    setHovered(value)
    onHoverChange?.(value)
  }

  return (
    <div
      role="group"
      aria-label={label}
      className="relative z-20 flex w-fit flex-col items-stretch gap-0.5 self-start rounded-2xl bg-neutral-200 p-1.5 dark:bg-neutral-900"
      onMouseEnter={() => setHoverState(true)}
      onMouseLeave={() => setHoverState(false)}
    >
      {items.map((item) => {
        const active = pathname === item.href
        return (
          <PillLinkItem key={item.href} item={item} active={active} layoutId={layoutId} hovered={hovered} />
        )
      })}
    </div>
  )
}

function PillLinkItem({
  item,
  active,
  layoutId,
  hovered,
}: {
  item: PillItem
  active: boolean
  layoutId: string
  hovered: boolean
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
          width: hovered ? "auto" : 0,
          opacity: hovered ? 1 : 0,
          marginLeft: hovered ? 8 : 0,
          paddingRight: hovered ? 12 : 0,
        }}
        transition={{ duration: 0.2, ease: "easeInOut" }}
        className="relative z-10 overflow-hidden whitespace-pre"
      >
        {item.label}
        {item.soon && <span className="ml-2 text-xs font-normal opacity-70">Pronto</span>}
      </motion.span>
    </Link>
  )
}
