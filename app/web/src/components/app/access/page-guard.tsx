import { Suspense, type ReactNode } from "react"
import { unstable_rethrow } from "next/navigation"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { CODE_TEXT, errorMessage } from "@/lib/api/api-errors"
import type { Permission } from "@/lib/session/permission-keys"
import { getMe } from "@/lib/session/server"
import type { Me } from "@/lib/session/session-provider"
import { RefreshError } from "./refresh-error"

type Props = {
  /** El mismo permiso que en nav.config.ts; null si la ve cualquiera con sesión. */
  permission: Permission | null
  children: ReactNode
}

/**
 * Raíz de toda página del dashboard. Comprueba en el servidor la sesión (sin ella, a
 * /login) y el permiso; hasta entonces lo de dentro ni se ejecuta. El layout no basta:
 * no se vuelve a pedir al cambiar de página. guarded.test.ts lo exige.
 */
export function PageGuard(props: Props) {
  return (
    <Suspense fallback={<LoadingState rows={6} />}>
      <Guard {...props} />
    </Suspense>
  )
}

export async function Guard({ permission, children }: Props) {
  let me: Me
  try {
    me = await getMe()
  } catch (err) {
    unstable_rethrow(err)
    return <RefreshError description={errorMessage(err)} />
  }
  if (!me.activeTenantId) {
    return <NoPermission title="Tu cuenta no puede entrar todavía" description={me.tenants.length ? CODE_TEXT.TENANT_REQUIRED : CODE_TEXT.NO_TENANT} action={null} />
  }
  if (permission && !me.permissions.includes(permission)) return <NoPermission />
  return <>{children}</>
}
