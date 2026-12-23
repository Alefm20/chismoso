// Traído de Error500: validación de entrada de las server actions.
import { describe, expect, it } from "vitest"
import { validateForm } from "./validate"

const form = (entries: Record<string, string>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(entries)) fd.set(k, v)
  return fd
}

describe("validateForm", () => {
  it("devuelve los valores recortados cuando todo es válido", () => {
    const r = validateForm(form({ email: "  Ana@Example.com ", password: "12345678" }), {
      email: { required: true, email: true },
      password: { required: true, minLength: 8 },
    })
    expect(r).toEqual({ ok: true, values: { email: "ana@example.com", password: "12345678" } })
  })

  it("devuelve un error en español por campo", () => {
    const r = validateForm(form({ email: "no-es-email", password: "corta", confirm: "otra" }), {
      email: { required: true, email: true },
      password: { required: true, minLength: 8 },
      confirm: { sameAs: "password" },
      name: { required: true },
    })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.errors).toEqual({
        email: "Escribe un correo válido",
        password: "Debe tener al menos 8 caracteres",
        confirm: "No coincide",
        name: "Campo obligatorio",
      })
    }
  })

  it("los campos opcionales vacíos no dan error", () => {
    expect(validateForm(form({}), { name: { maxLength: 5 } })).toEqual({ ok: true, values: { name: "" } })
  })
})
