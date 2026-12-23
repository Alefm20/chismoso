"use client"
// Formulario de configuración en página (sin diálogo): Card + form no controlado con
// validación y guardado.
import { useState, type FormEvent, type ReactNode } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { errorMessage } from "@/lib/api/api-errors"
import { apiFieldErrors, type FieldErrors } from "./form-dialog"

export function SettingsForm({
  title,
  description,
  children,
  validate,
  onSubmit,
  submitLabel = "Guardar cambios",
}: {
  title: string
  description?: ReactNode
  children: (errors: FieldErrors) => ReactNode
  validate?: (form: FormData) => FieldErrors
  onSubmit: (form: FormData) => Promise<void>
  submitLabel?: string
}) {
  const [errors, setErrors] = useState<FieldErrors>({})
  const [saving, setSaving] = useState(false)

  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const found = validate?.(form) ?? {}
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setSaving(true)
    try {
      await onSubmit(form)
      toast.success("Cambios guardados")
    } catch (err) {
      setErrors(apiFieldErrors(err))
      toast.error(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <form onSubmit={(e) => void handle(e)} noValidate className="flex flex-col gap-4">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">{children(errors)}</CardContent>
        <CardFooter className="justify-end">
          <Button type="submit" disabled={saving}>
            {saving ? "Guardando…" : submitLabel}
          </Button>
        </CardFooter>
      </form>
    </Card>
  )
}
