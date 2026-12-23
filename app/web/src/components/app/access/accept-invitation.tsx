"use client"
import { useActionState } from "react"
import Link from "next/link"
import { TextField } from "@/components/ds/forms/fields"
import { Button } from "@/components/ui/button"
import { acceptInvitationAction } from "@/lib/actions/auth"
import type { FormState } from "@/lib/actions/validate"
import { AuthCard, FormMessage, linkClass, useFormRedirect } from "./auth-form"

const INITIAL: FormState = { error: null }

export type Invitation = { email: string; tenantName: string; roleName: string; userExists: boolean }

export type InvitationPreview = { invitation: Invitation } | { problem: string }

/**
 * Aceptar una invitación: quien no tiene cuenta la crea aquí y entra directamente. La página
 * lo pinta siempre, sirva o no la invitación: al entrar se repinta con ella ya usada, y si
 * este componente desapareciera se perdería el salto a la web.
 */
export function AcceptInvitation({ token, preview }: { token: string; preview: InvitationPreview }) {
  const [state, action, pending] = useActionState(acceptInvitationAction, INITIAL)
  const leaving = useFormRedirect(state)
  const busy = leaving || pending
  if ("problem" in preview) {
    if (busy) return <AuthCard title="Invitación aceptada" description="Entrando…">{null}</AuthCard>
    return (
      <AuthCard title="Esta invitación no sirve">
        <div className="flex flex-col gap-4">
          <FormMessage error={preview.problem} />
          <Link href="/login" className={linkClass}>
            Ir a la entrada
          </Link>
        </div>
      </AuthCard>
    )
  }
  const { invitation } = preview
  const needsAccount = !invitation.userExists
  return (
    <AuthCard title="Aceptar la invitación" description={`Te han invitado a ${invitation.tenantName} con el rol ${invitation.roleName}.`}>
      <form action={action} className="flex flex-col gap-4" noValidate>
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="needsAccount" value={needsAccount ? "1" : "0"} />
        <FormMessage error={state.error} />
        {!state.spent && (
          <>
            <TextField id="email" name="email" label="Correo" type="email" autoComplete="username" value={invitation.email} readOnly />
            {needsAccount && (
              <>
                <TextField id="name" name="name" label="Tu nombre" autoComplete="name" defaultValue={state.values?.name} error={state.fieldErrors?.name} />
                <TextField id="password" name="password" label="Contraseña" type="password" autoComplete="new-password" hint="Al menos 8 caracteres" error={state.fieldErrors?.password} />
                <TextField id="confirm" name="confirm" label="Repite la contraseña" type="password" autoComplete="new-password" error={state.fieldErrors?.confirm} />
              </>
            )}
            <Button type="submit" disabled={busy}>
              {busy ? "Un momento…" : needsAccount ? "Crear cuenta y entrar" : "Aceptar"}
            </Button>
          </>
        )}
        <Link href="/login" className={linkClass}>
          Ir a la entrada
        </Link>
      </form>
    </AuthCard>
  )
}
