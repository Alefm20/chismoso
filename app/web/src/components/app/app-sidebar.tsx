"use client"

import { useState } from "react"
import { usePathname } from "next/navigation"
import { motion } from "motion/react"

import { activeHref, NAV, NAV_GROUPS, type NavGroup } from "@/components/app/nav/nav.config"
import { SidebarPillGroup } from "@/components/app/sidebar-pill-group"
import { usePermissions } from "@/components/ds/permissions/permissions"
import { ThemeModeSwitch } from "@/components/app/theme-mode-switch"

const allGroups = NAV_GROUPS.map((label) => ({
  label,
  items: NAV.filter((n) => n.group === label).map(({ label, href, icon: Icon, permission, ready }) => ({
    label,
    href,
    icon: <Icon size={22} />,
    soon: !ready,
    permission,
  })),
}))

function AppSidebar() {
  // Solo oculta: cada página lo comprueba en el servidor (PageGuard).
  const { can } = usePermissions()
  const groups = allGroups
    .map((g) => ({ ...g, items: g.items.filter((i) => !i.permission || can(i.permission)) }))
    .filter((g) => g.items.length > 0)
  // Un grupo puede tener el ratón y otro el foco: la barra es ancha mientras quede alguno abierto.
  const [open, setOpen] = useState<Partial<Record<NavGroup, boolean>>>({})
  const expanded = Object.values(open).some(Boolean)
  // Entre todos los grupos: /settings/tiodomin y /settings están en grupos distintos.
  const active = activeHref(usePathname())

  return (
    <motion.aside
      animate={{ width: expanded ? 288 : 84 }}
      transition={{ type: "spring", stiffness: 400, damping: 32, mass: 0.8 }}
      className="sticky top-14 flex h-[calc(100vh-3.5rem)] shrink-0 flex-col items-start justify-between gap-6 overflow-x-hidden overflow-y-auto px-4 py-6"
    >
      <nav aria-label="Principal" className="flex flex-col items-start gap-3">
        {groups.map((group) => (
          <SidebarPillGroup
            key={group.label}
            label={group.label}
            layoutId={`sidebar-${group.label}-active`}
            items={group.items}
            activeHref={active}
            onOpenChange={(value) => setOpen((prev) => ({ ...prev, [group.label]: value }))}
          />
        ))}
      </nav>
      <ThemeModeSwitch />
    </motion.aside>
  )
}

export { AppSidebar }
