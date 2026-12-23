// Validación de los formularios de acceso (traída de Error500): se revisa el FormData antes
// de llamar a la API y se devuelve un error en español por campo.

export type FieldRule = {
  required?: boolean
  email?: boolean
  minLength?: number
  maxLength?: number
  /** El valor debe ser igual al de otro campo (confirmar contraseña). */
  sameAs?: string
}

export type ValidationResult<K extends string> =
  | { ok: true; values: Record<K, string> }
  | { ok: false; errors: Partial<Record<K, string>> }

/** Resultado de una server action de formulario. */
export type FormState = {
  error: string | null
  fieldErrors?: Record<string, string>
  success?: string | null
  /** Lo que se había escrito, para no perderlo: React vacía el formulario al terminar la acción. Nunca contraseñas ni tokens. */
  values?: { email?: string; name?: string }
  /** Ha ido bien: el navegador abre esta ruta desde cero (ver useFormRedirect). */
  redirectTo?: string
  /** El enlace de invitación o de contraseña ya no sirve. */
  spent?: boolean
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function validateForm<K extends string>(form: FormData, rules: Record<K, FieldRule>): ValidationResult<K> {
  const values = {} as Record<K, string>
  const errors: Partial<Record<K, string>> = {}
  for (const key of Object.keys(rules) as K[]) {
    const raw = form.get(key)
    const rule = rules[key]
    let value = typeof raw === "string" ? raw : ""
    if (!/password|confirm/i.test(key)) value = value.trim()
    if (rule.email) value = value.toLowerCase()
    values[key] = value
  }
  for (const key of Object.keys(rules) as K[]) {
    const rule = rules[key]
    const value = values[key]
    if (!value) {
      if (rule.required) errors[key] = "Campo obligatorio"
      else if (rule.sameAs && values[rule.sameAs as K]) errors[key] = "No coincide"
      continue
    }
    if (rule.email && !EMAIL_RE.test(value)) errors[key] = "Escribe un correo válido"
    else if (rule.minLength && value.length < rule.minLength) errors[key] = `Debe tener al menos ${rule.minLength} caracteres`
    else if (rule.maxLength && value.length > rule.maxLength) errors[key] = `Máximo ${rule.maxLength} caracteres`
    else if (rule.sameAs && value !== values[rule.sameAs as K]) errors[key] = "No coincide"
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, values }
}
