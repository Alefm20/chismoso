import type { ReactNode } from "react"
import { unstable_rethrow } from "next/navigation"
import { errorMessage } from "@/lib/api/api-errors"
import { getMe } from "@/lib/session/server"
import { SessionProvider, type Me } from "@/lib/session/session-provider"
import { RefreshError } from "./refresh-error"

/** Marco del dashboard: sin sesión, a /login; con ella, la pone al alcance de los componentes de cliente. */
export async function SessionGate({ children }: { children: ReactNode }) {
  let me: Me
  try {
    me = await getMe()
  } catch (err) {
    unstable_rethrow(err)
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center p-6">
        <RefreshError title="No se pudo abrir Chismoso" description={errorMessage(err)} />
      </main>
    )
  }
  // key: si la misma pestaña pasa a ser de otra persona, no queda montado nada de la anterior.
  return <SessionProvider key={me.user.id} me={me}>{children}</SessionProvider>
}
