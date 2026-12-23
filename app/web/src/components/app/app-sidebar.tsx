"use client"

import { useState } from "react"
import { motion } from "motion/react"
import {
  BellIcon,
  BotIcon,
  LayoutGridIcon,
  SettingsIcon,
  SparklesIcon,
} from "lucide-animated"

import { SidebarPillGroup } from "@/components/app/sidebar-pill-group"
import { ThemeModeSwitch } from "@/components/app/theme-mode-switch"

const resumenItem = [
  { label: "Resumen", icon: <LayoutGridIcon size={22} />, href: "/" },
]

const controlItems = [
  { label: "Asistente", icon: <SparklesIcon size={22} />, href: "/assistant" },
  { label: "Centro del agente", icon: <BotIcon size={22} />, href: "/agent" },
  { label: "Notificaciones", icon: <BellIcon size={22} />, href: "/notifications" },
  { label: "Configuración", icon: <SettingsIcon size={22} />, href: "/settings" },
]

function AppSidebar() {
  const [expanded, setExpanded] = useState(false)

  return (
    <motion.aside
      animate={{ width: expanded ? 288 : 84 }}
      transition={{ type: "spring", stiffness: 400, damping: 32, mass: 0.8 }}
      className="sticky top-14 flex h-[calc(100vh-3.5rem)] shrink-0 flex-col items-start justify-between overflow-x-hidden overflow-y-auto px-4 py-6"
    >
      <div className="flex flex-col items-start gap-6">
        <SidebarPillGroup
          layoutId="sidebar-resumen-active"
          items={resumenItem}
          onHoverChange={setExpanded}
        />
        <SidebarPillGroup
          layoutId="sidebar-control-active"
          items={controlItems}
          onHoverChange={setExpanded}
        />
      </div>
      <ThemeModeSwitch />
    </motion.aside>
  )
}

export { AppSidebar }
