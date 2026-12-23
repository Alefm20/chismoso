"use server"
// Cambiar la propia contraseña. No escribir aquí en el registro: pasan contraseñas.
import { headers } from "next/headers"
import type { ActionResult } from "@/lib/api/api-errors"
import { getApi, unwrap } from "@/lib/api/client"
import { signOut } from "@/lib/session/auth"
import { clientIp } from "@/lib/session/client-ip"
import { trySignIn } from "@/lib/session/sign-in"
import { attempt } from "@/server-actions/result"

/**
 * La API cierra todas las sesiones, también esta. Para seguir dentro se entra otra vez
 * desde el servidor con la contraseña nueva; nunca se cambia el número de sesión de la
 * cookie que ya hay. Si eso falla, `redirectTo` lleva a /login.
 */
export async function changePasswordAction(input: { currentPassword: string; newPassword: string }): Promise<ActionResult<{ redirectTo: string | null }>> {
  const result = await attempt(async () => {
    const api = await getApi()
    const { currentPassword, newPassword } = input
    const { email } = unwrap(await api.GET("/me")).user
    const ip = clientIp(await headers())
    unwrap(await api.POST("/me/password", { body: { currentPassword, newPassword, ...(ip ? { ip } : {}) } }))
    if ((await trySignIn(email, newPassword)) === null) return { redirectTo: null }
    await signOut({ redirect: false })
    return { redirectTo: "/login?reset=1" }
  })
  if (result.error !== null && result.code === "CURRENT_PASSWORD_INVALID") return { ...result, fieldErrors: { currentPassword: result.error } }
  return result
}
