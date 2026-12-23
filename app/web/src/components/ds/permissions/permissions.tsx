"use client"
// Permisos de la persona en pantalla. Los pone SessionProvider con GET /me. Solo ocultan:
// quien decide es la API, y PageGuard en cada página.

import { createContext, useContext, useMemo, type ReactNode } from "react"
import { isPermission, PERMISSION_KEYS, type Permission } from "@/lib/session/permission-keys"

export { isPermission, PERMISSION_KEYS, type Permission }

type PermissionsValue = {
  permissions: ReadonlySet<Permission>
  can: (permission: Permission) => boolean
}

const PermissionsContext = createContext<PermissionsValue | null>(null)

export function PermissionsProvider({
  permissions,
  children,
}: {
  /** Claves desconocidas (p. ej. de una API más nueva) se ignoran. */
  permissions: readonly string[]
  children: ReactNode
}) {
  const value = useMemo<PermissionsValue>(() => {
    const set = new Set(permissions.filter(isPermission))
    return { permissions: set, can: (p) => set.has(p) }
  }, [permissions])
  return <PermissionsContext.Provider value={value}>{children}</PermissionsContext.Provider>
}

/** Sin proveedor no se concede nada (denegar por defecto). */
export function usePermissions(): PermissionsValue {
  return useContext(PermissionsContext) ?? { permissions: new Set(), can: () => false }
}

/** Pinta `children` solo si se tiene el permiso; si no, `fallback` (nada por defecto). */
export function Can({
  permission,
  fallback = null,
  children,
}: {
  permission: Permission
  fallback?: ReactNode
  children: ReactNode
}) {
  const { can } = usePermissions()
  return <>{can(permission) ? children : fallback}</>
}
