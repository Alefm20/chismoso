"use client"
import { useActionState } from "react"
import Link from "next/link"
import { TextField } from "@/components/ds/forms/fields"
import { Button } from "@/components/ui/button"
import { requestResetAction } from "@/lib/actions/auth"
import type { FormState } from "@/lib/actions/validate"
import { AuthCard, FormMessage, linkClass } from "./auth-form"

const INITIAL: FormState = { error: null }

export function RequestResetForm() {
  const [state, action, pending] = useActionState(requestResetAction, INITIAL)
  return (
    <AuthCard title="Recuperar la contraseña" description="Avisaremos a quien administra los usuarios para que te dé un enlace.">
      {state.success ? (
        <div className="flex flex-col gap-4">
          <FormMessage success={state.success} />
          <Link href="/login" className={linkClass}>
            Volver a la entrada
          </Link>
        </div>
      ) : (
        <form action={action} className="flex flex-col gap-4" noValidate>
          <FormMessage error={state.error} />
          <TextField id="email" name="email" label="Correo" type="email" autoComplete="username" defaultValue={state.values?.email} error={state.fieldErrors?.email} />
          <Button type="submit" disabled={pending}>
            {pending ? "Enviando…" : "Pedir un enlace"}
          </Button>
          <Link href="/login" className={linkClass}>
            Volver a la entrada
          </Link>
        </form>
      )}
    </AuthCard>
  )
}
