"use client"

import type { ReactNode } from "react"
import { AppSidebar } from "@/components/app/app-sidebar"
import { DashboardChrome } from "@/components/app/dashboard-chrome"
import { DashboardHeader } from "@/components/app/header/dashboard-header"
import { HeaderProvider } from "@/components/app/header/header-provider"
import { AssistantHost } from "@/components/assistant/shells/assistant-host"
import { AssistantProvider } from "@/components/assistant/state/assistant-provider"
import { useBrowserPerson } from "@/lib/session/browser-person"
import { useSession } from "@/lib/session/session-provider"
import { usePermissions } from "@/components/ds/permissions/permissions"

/** Cabecera, menú, contenido y asistente. Quien no puede usar la IA no lo monta: ni botón, ni atajo, ni sondeo de planes. */
export function AppShell({ children }: { children: ReactNode }) {
  const { me } = useSession()
  useBrowserPerson(me.user.id)
  const withAssistant = usePermissions().can("ia.usar")
  const chrome = (
    <DashboardChrome header={<DashboardHeader />} sidebar={<AppSidebar />} assistant={withAssistant ? <AssistantHost /> : null}>
      {children}
    </DashboardChrome>
  )
  return <HeaderProvider>{withAssistant ? <AssistantProvider userId={me.user.id}>{chrome}</AssistantProvider> : chrome}</HeaderProvider>
}
