"use client"
// Diálogo de formulario: Dialog + form no controlado (FormData) con validación en el
// navegador, errores por campo y aviso al guardar.
import { useState, type FormEvent, type ReactElement, type ReactNode } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { ApiError, errorMessage } from "@/lib/api/api-errors"
import { cn } from "@/lib/utils"

export type FieldErrors = Record<string, string>

/** Lee un texto recortado del formulario. */
export const text = (f: FormData, key: string) => String(f.get(key) ?? "").trim()

/** Errores de «obligatorio» para las claves vacías. */
export function required(f: FormData, keys: readonly string[]): FieldErrors {
  return Object.fromEntries(keys.filter((k) => !text(f, k)).map((k) => [k, "Campo obligatorio"]))
}

export const apiFieldErrors = (err: unknown): FieldErrors => (err instanceof ApiError ? err.fieldErrors : {})

export function FormDialog({
  title,
  description,
  trigger,
  children = () => null,
  validate,
  onSubmit,
  submitLabel = "Guardar",
  successMessage = "Guardado",
  destructive,
  wide,
  open: controlledOpen,
  onOpenChange,
}: {
  title: string
  description?: ReactNode
  /** Botón que lo abre. Sin él (p. ej. desde un menú), usa `open` y `onOpenChange`. */
  trigger?: ReactElement
  /** Campos; reciben los errores por nombre de campo. */
  children?: (errors: FieldErrors) => ReactNode
  validate?: (form: FormData) => FieldErrors
  /** Guarda. Si lanza ApiError (unwrapAction), el diálogo sigue abierto con lo escrito y muestra el fallo. */
  onSubmit: (form: FormData) => Promise<void>
  submitLabel?: string
  /** Aviso al terminar; null si la pantalla ya lo dice de otra forma. */
  successMessage?: string | null
  /** El botón principal en rojo, para lo que no se deshace fácil. */
  destructive?: boolean
  wide?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [ownOpen, setOwnOpen] = useState(false)
  const open = controlledOpen ?? ownOpen
  const setOpen = (o: boolean) => {
    setOwnOpen(o)
    onOpenChange?.(o)
  }
  const [errors, setErrors] = useState<FieldErrors>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const found = validate?.(form) ?? {}
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setSaving(true)
    setFailure(null)
    try {
      await onSubmit(form)
      if (successMessage) toast.success(successMessage)
      setOpen(false)
    } catch (err) {
      setErrors(apiFieldErrors(err))
      setFailure(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) {
          setErrors({})
          setFailure(null)
        }
      }}
    >
      {trigger && <DialogTrigger render={trigger} />}
      <DialogContent className={cn("max-h-[90vh] overflow-y-auto", wide ? "sm:max-w-2xl" : "sm:max-w-lg")}>
        <form onSubmit={(e) => void handle(e)} className="flex flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          {children(errors)}
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" type="button" />}>Cancelar</DialogClose>
            <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={saving}>
              {saving ? "Guardando…" : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
