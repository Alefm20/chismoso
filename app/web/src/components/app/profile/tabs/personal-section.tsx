"use client"

import { useEffect, useMemo, useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Reveal } from "@/components/ui/reveal"
import {
  PERSONAL_FIELDS,
  type PersonalField,
  type PersonalProfile,
  type PersonalProfileInput,
} from "@/lib/api/profile-types"
import {
  prefillPersonalProfile,
  previewSignature,
  updatePersonalProfile,
} from "@/server-actions/profile"

type FormValues = Record<PersonalField, string>

const FIELDS: {
  name: PersonalField
  label: string
  type: "text" | "email" | "tel" | "url"
  autoComplete?: string
  placeholder?: string
  wide?: boolean
}[] = [
  { name: "fullName", label: "Nombre completo", type: "text", autoComplete: "name" },
  { name: "headline", label: "Titular", type: "text", placeholder: "Desarrollador full-stack" },
  { name: "email", label: "Correo", type: "email", autoComplete: "email" },
  { name: "phone", label: "Teléfono", type: "tel", autoComplete: "tel" },
  { name: "location", label: "Ubicación", type: "text", wide: true },
  { name: "portfolioUrl", label: "Portafolio", type: "url", placeholder: "https://" },
  { name: "linkedinUrl", label: "LinkedIn", type: "url", placeholder: "https://linkedin.com/in/…" },
  { name: "githubUrl", label: "GitHub", type: "url", placeholder: "https://github.com/…" },
  { name: "websiteUrl", label: "Web", type: "url", placeholder: "https://" },
  { name: "bookingUrl", label: "Agenda", type: "url", placeholder: "https://cal.com/…", wide: true },
]

function toForm(source: Partial<Record<PersonalField, string | null>> | null): FormValues {
  return Object.fromEntries(
    PERSONAL_FIELDS.map((f) => [f, source?.[f] ?? ""]),
  ) as FormValues
}

// PUT reemplaza el registro: siempre los 10 campos, vacío → null.
function toInput(values: FormValues): PersonalProfileInput {
  return Object.fromEntries(
    PERSONAL_FIELDS.map((f) => {
      const v = values[f].trim()
      return [f, v === "" ? null : v]
    }),
  ) as PersonalProfileInput
}

const PREVIEW_DEBOUNCE_MS = 400

export function PersonalSection({
  profile,
  hasMasterResume,
}: {
  profile: PersonalProfile
  hasMasterResume: boolean
}) {
  const [values, setValues] = useState<FormValues>(() => toForm(profile))
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  const [isSaving, startSaving] = useTransition()
  const [isPrefilling, startPrefilling] = useTransition()
  const [prefillNote, setPrefillNote] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ html: string } | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const input = useMemo(() => toInput(values), [values])
  const isEmpty = PERSONAL_FIELDS.every((f) => profile[f] === null)

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      const result = await previewSignature(input)
      if (cancelled) return
      if (result.error || !result.preview) {
        setPreviewError(result.error ?? "No se pudo generar la vista previa")
        return
      }
      setPreviewError(null)
      setPreview({ html: result.preview.html })
    }, PREVIEW_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [input])

  function setField(name: PersonalField, value: string) {
    setValues((prev) => ({ ...prev, [name]: value }))
  }

  function save() {
    startSaving(async () => {
      const result = await updatePersonalProfile(input)
      if (result.fieldErrors) {
        setFieldErrors(result.fieldErrors)
        toast.error(result.error ?? "Revisa los campos marcados")
        return
      }
      if (result.error) {
        toast.error(result.error)
        return
      }
      setFieldErrors({})
      toast.success("Datos personales guardados")
    })
  }

  function prefill() {
    startPrefilling(async () => {
      const result = await prefillPersonalProfile()
      if (result.error || !result.prefill) {
        toast.error(result.error ?? "No se pudo leer el CV")
        return
      }
      const { source, ...data } = result.prefill
      setValues(toForm(data))
      setFieldErrors({})
      setPrefillNote(
        source.preferences
          ? "Rellenado desde el CV maestro; teléfono o correo vienen de tus preferencias. Revisa y guarda."
          : "Rellenado desde el CV maestro. Revisa y guarda.",
      )
    })
  }

  return (
    <Reveal className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">Datos personales</h2>
          <p className="text-xs text-muted-foreground">
            Tu identidad y enlaces: firman los correos que se envían.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Button
            type="button"
            variant="outline"
            onClick={prefill}
            disabled={!hasMasterResume || isPrefilling}
            aria-describedby={hasMasterResume ? undefined : "personal-prefill-reason"}
          >
            {isPrefilling ? "Rellenando…" : "Rellenar desde el CV"}
          </Button>
          {!hasMasterResume && (
            <p id="personal-prefill-reason" className="text-xs text-muted-foreground">
              Aún no hay CV maestro
            </p>
          )}
        </div>
      </div>

      {prefillNote && (
        <p role="status" className="text-xs text-muted-foreground">
          {prefillNote}
        </p>
      )}
      {isEmpty && !prefillNote && (
        <p className="text-xs text-muted-foreground">
          Aún no has guardado datos personales.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            {FIELDS.map((field) => {
              const id = `personal-${field.name}`
              const errors = fieldErrors[field.name]
              const errorId = `${id}-error`
              return (
                <div
                  key={field.name}
                  className={`flex flex-col gap-1.5 ${field.wide ? "sm:col-span-2" : ""}`}
                >
                  <Label htmlFor={id} className="text-xs">
                    {field.label}
                  </Label>
                  <Input
                    id={id}
                    name={field.name}
                    type={field.type}
                    autoComplete={field.autoComplete}
                    placeholder={field.placeholder}
                    value={values[field.name]}
                    onChange={(e) => setField(field.name, e.target.value)}
                    aria-invalid={errors ? true : undefined}
                    aria-describedby={errors ? errorId : undefined}
                  />
                  {errors && (
                    <p id={errorId} className="text-xs text-destructive">
                      {errors.join(", ")}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
          <div className="flex justify-end">
            <Button type="submit" disabled={isSaving}>
              {isSaving ? "Guardando…" : "Guardar datos personales"}
            </Button>
          </div>
        </form>

        <section aria-labelledby="personal-preview-heading" className="space-y-2">
          <h3 id="personal-preview-heading" className="text-xs font-medium text-muted-foreground">
            Vista previa de la firma
          </h3>
          {values.fullName.trim() === "" && (
            <p className="text-xs text-muted-foreground">
              Sin nombre, los correos se firman con la cabecera de tu CV
            </p>
          )}
          {previewError ? (
            <p role="alert" className="text-xs text-destructive">
              {previewError}
            </p>
          ) : preview ? (
            <iframe
              title="Vista previa de la firma"
              sandbox=""
              srcDoc={preview.html}
              className="h-48 w-full rounded-md border bg-white"
            />
          ) : (
            <p aria-live="polite" className="text-xs text-muted-foreground">
              Generando vista previa…
            </p>
          )}
        </section>
      </div>
    </Reveal>
  )
}
