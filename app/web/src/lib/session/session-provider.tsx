"use client"
// La persona que ha entrado y sus permisos, para los componentes de cliente. Lo rellena
// SessionGate en el servidor; no se guarda en el navegador.
import { createContext, useContext, useMemo, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import type { paths } from "@/lib/api/schema"

export type Me = paths["/me"]["get"]["responses"]["200"]["content"]["application/json"]

type SessionValue = {
  me: Me
  /** Vuelve a leer la sesión y los permisos, y los datos de la pantalla. */
  reload: () => void
}

const SessionContext = createContext<SessionValue | null>(null)

export function SessionProvider({ me, children }: { me: Me; children: ReactNode }) {
  const router = useRouter()
  const value = useMemo(() => ({ me, reload: () => router.refresh() }), [me, router])
  return (
    <SessionContext.Provider value={value}>
      <PermissionsProvider permissions={me.permissions}>{children}</PermissionsProvider>
    </SessionContext.Provider>
  )
}

export function useSession(): SessionValue {
  const ctx = useContext(SessionContext)
  if (!ctx) throw new Error("useSession fuera de SessionProvider")
  return ctx
}
