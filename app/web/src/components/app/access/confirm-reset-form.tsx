"use client"
import { useActionState } from "react"
import Link from "next/link"
import { TextField } from "@/components/ds/forms/fields"
import { Button } from "@/components/ui/button"
import { confirmResetAction } from "@/lib/actions/auth"
import type { FormState } from "@/lib/actions/validate"
import { AuthCard, FormMessage, linkClass, useFormRedirect } from "./auth-form"

const INITIAL: FormState = { error: null }

/** Elegir la contraseña nueva con el token del enlace (un solo uso, una hora). */
export function ConfirmResetForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(confirmResetAction, INITIAL)
  const busy = useFormRedirect(state) || pending
  const useless = !token || state.spent
  return (
    <AuthCard title="Elige otra contraseña" description="Al cambiarla se cerrará tu sesión en todos tus equipos.">
      <form action={action} className="flex flex-col gap-4" noValidate>
        <input type="hidden" name="token" value={token} />
        <FormMessage error={token ? state.error : "Falta una parte del enlace. Ábrelo entero o pide otro."} />
        {!useless && (
          <>
            <TextField id="password" name="password" label="Contraseña nueva" type="password" autoComplete="new-password" hint="Al menos 8 caracteres" error={state.fieldErrors?.password} />
            <TextField id="confirm" name="confirm" label="Repite la contraseña" type="password" autoComplete="new-password" error={state.fieldErrors?.confirm} />
            <Button type="submit" disabled={busy}>
              {busy ? "Guardando…" : "Cambiar contraseña"}
            </Button>
          </>
        )}
        <Link href="/recuperar" className={linkClass}>
          Pedir otro enlace
        </Link>
      </form>
    </AuthCard>
  )
}
