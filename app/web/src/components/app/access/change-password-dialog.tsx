"use client"
import { TextField } from "@/components/ds/forms/fields"
import { FormDialog } from "@/components/ds/screens/form-dialog"
import { changePasswordAction } from "@/lib/actions/account"
import { validateForm } from "@/lib/actions/validate"
import { unwrapAction } from "@/lib/api/api-errors"

const RULES = {
  currentPassword: { required: true, maxLength: 200 },
  password: { required: true, minLength: 8, maxLength: 200 },
  confirm: { required: true, sameAs: "password" },
}

export function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Cambiar mi contraseña"
      description="Seguirás dentro en este equipo. En los demás tendrás que volver a entrar."
      submitLabel="Cambiar contraseña"
      successMessage="Contraseña cambiada"
      validate={(form) => {
        const v = validateForm(form, RULES)
        return v.ok ? {} : (v.errors as Record<string, string>)
      }}
      onSubmit={async (form) => {
        const { redirectTo } = unwrapAction(
          await changePasswordAction({ currentPassword: String(form.get("currentPassword")), newPassword: String(form.get("password")) }),
        )
        if (redirectTo) window.location.replace(redirectTo)
      }}
    >
      {(errors) => (
        <>
          <TextField id="current-password" name="currentPassword" label="Contraseña actual" type="password" autoComplete="current-password" error={errors.currentPassword} />
          <TextField id="new-password" name="password" label="Contraseña nueva" type="password" autoComplete="new-password" hint="Al menos 8 caracteres" error={errors.password ?? errors.newPassword} />
          <TextField id="confirm-password" name="confirm" label="Repite la nueva" type="password" autoComplete="new-password" error={errors.confirm} />
        </>
      )}
    </FormDialog>
  )
}
