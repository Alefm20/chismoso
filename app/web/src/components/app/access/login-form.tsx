"use client"
import { useActionState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { TextField } from "@/components/ds/forms/fields"
import { Button } from "@/components/ui/button"
import { loginAction } from "@/lib/actions/auth"
import type { FormState } from "@/lib/actions/validate"
import { AuthCard, FormMessage, linkClass, useFormRedirect } from "./auth-form"

const INITIAL: FormState = { error: null }

/** Avisos según de dónde se viene (?reset=1, ?caducada=1…). */
const NOTICES: [param: string, value: string, text: string][] = [
  ["reset", "1", "Contraseña cambiada. Ya puedes entrar con la nueva."],
  ["invitacion", "1", "Invitación aceptada. Entra con tu correo y tu contraseña."],
  ["salida", "1", "Has salido."],
  ["salida", "parcial", "Has salido en este equipo, pero no hemos podido cerrar tu sesión en los demás. Vuelve a entrar y sal otra vez."],
  ["caducada", "1", "Tu sesión se ha cerrado. Vuelve a entrar."],
]

export function LoginForm() {
  const params = useSearchParams()
  const [state, action, pending] = useActionState(loginAction, INITIAL)
  const leaving = useFormRedirect(state)
  const notice = NOTICES.find(([param, value]) => params.get(param) === value)?.[2]
  const busy = pending || leaving
  return (
    <AuthCard title="Entrar en Chismoso" description="Escribe tu correo y tu contraseña.">
      <form action={action} className="flex flex-col gap-4" noValidate>
        <input type="hidden" name="callbackUrl" value={params.get("callbackUrl") ?? "/"} />
        <FormMessage error={state.error} success={notice} />
        <TextField id="email" name="email" label="Correo" type="email" autoComplete="username" defaultValue={state.values?.email} error={state.fieldErrors?.email} />
        <TextField id="password" name="password" label="Contraseña" type="password" autoComplete="current-password" error={state.fieldErrors?.password} />
        <Button type="submit" disabled={busy}>
          {busy ? "Entrando…" : "Entrar"}
        </Button>
        <Link href="/recuperar" className={linkClass}>
          He olvidado mi contraseña
        </Link>
      </form>
    </AuthCard>
  )
}
