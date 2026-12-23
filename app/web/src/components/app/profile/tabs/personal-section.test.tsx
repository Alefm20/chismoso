import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { PersonalSection } from "./personal-section"
import type { PersonalProfile } from "@/lib/api/profile-types"

const actions = vi.hoisted(() => ({
  updatePersonalProfile: vi.fn(),
  prefillPersonalProfile: vi.fn(),
  previewSignature: vi.fn(),
}))
vi.mock("@/server-actions/profile", () => actions)
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const empty: PersonalProfile = {
  fullName: null, headline: null, email: null, phone: null, location: null,
  portfolioUrl: null, linkedinUrl: null, githubUrl: null, websiteUrl: null, bookingUrl: null,
  updatedAt: null,
}

beforeEach(() => {
  actions.previewSignature.mockResolvedValue({ preview: { html: "<p>Ana</p>", text: "Ana" }, error: null })
  actions.updatePersonalProfile.mockResolvedValue({ profile: empty, error: null, fieldErrors: null })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("PersonalSection", () => {
  it("guardar envía los 10 campos, vacíos como null", async () => {
    render(<PersonalSection profile={{ ...empty, fullName: "Ana" }} hasMasterResume />)
    fireEvent.change(screen.getByLabelText("Correo"), { target: { value: "ana@x.com" } })
    fireEvent.click(screen.getByRole("button", { name: "Guardar datos personales" }))
    await waitFor(() => expect(actions.updatePersonalProfile).toHaveBeenCalledTimes(1))
    expect(actions.updatePersonalProfile).toHaveBeenCalledWith({
      fullName: "Ana", headline: null, email: "ana@x.com", phone: null, location: null,
      portfolioUrl: null, linkedinUrl: null, githubUrl: null, websiteUrl: null, bookingUrl: null,
    })
  })

  it("muestra los errores de campo devueltos por la API", async () => {
    actions.updatePersonalProfile.mockResolvedValue({
      profile: null, error: "Revisa los campos marcados", fieldErrors: { email: ["Correo no válido"] },
    })
    render(<PersonalSection profile={empty} hasMasterResume />)
    fireEvent.click(screen.getByRole("button", { name: "Guardar datos personales" }))
    expect(await screen.findByText("Correo no válido")).toBeTruthy()
    const input = screen.getByLabelText("Correo")
    expect(input.getAttribute("aria-invalid")).toBe("true")
    expect(input.getAttribute("aria-describedby")).toContain("personal-email-error")
  })

  it("rellenar desde el CV carga el formulario sin guardar", async () => {
    actions.prefillPersonalProfile.mockResolvedValue({
      prefill: { ...empty, fullName: "Ana CV", phone: "600", source: { resumeMaster: true, preferences: true } },
      error: null,
    })
    render(<PersonalSection profile={empty} hasMasterResume />)
    fireEvent.click(screen.getByRole("button", { name: "Rellenar desde el CV" }))
    await waitFor(() =>
      expect((screen.getByLabelText("Nombre completo") as HTMLInputElement).value).toBe("Ana CV"),
    )
    expect((screen.getByLabelText("Teléfono") as HTMLInputElement).value).toBe("600")
    expect(screen.getByText(/preferencias/i, { selector: "p" })).toBeTruthy()
    expect(actions.updatePersonalProfile).not.toHaveBeenCalled()
  })

  it("sin CV maestro el botón está desactivado con el motivo", () => {
    render(<PersonalSection profile={empty} hasMasterResume={false} />)
    const button = screen.getByRole("button", { name: "Rellenar desde el CV" }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(screen.getByText("Aún no hay CV maestro")).toBeTruthy()
  })

  it("la vista previa usa iframe con sandbox vacío y srcDoc", async () => {
    vi.useFakeTimers()
    try {
      render(<PersonalSection profile={{ ...empty, fullName: "Ana" }} hasMasterResume />)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500)
      })
      const frame = screen.getByTitle("Vista previa de la firma")
      expect(frame.tagName).toBe("IFRAME")
      expect(frame.getAttribute("sandbox")).toBe("")
      expect(frame.getAttribute("srcdoc")).toBe("<p>Ana</p>")
      expect(actions.previewSignature).toHaveBeenCalledWith(expect.objectContaining({ fullName: "Ana" }))
      expect(screen.queryByText("Sin nombre, los correos se firman con la cabecera de tu CV")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
  it("sin nombre muestra el aviso de la cabecera del CV", () => {
    render(<PersonalSection profile={empty} hasMasterResume />)
    expect(screen.getByText("Sin nombre, los correos se firman con la cabecera de tu CV")).toBeTruthy()
  })

  it("una respuesta antigua que llega tarde no sobrescribe la vigente", async () => {
    vi.useFakeTimers()
    try {
      let resolveOld: (v: unknown) => void = () => {}
      actions.previewSignature
        .mockImplementationOnce(() => new Promise((r) => { resolveOld = r }))
        .mockResolvedValueOnce({ preview: { html: "<p>Nuevo</p>", text: "Nuevo" }, error: null })
      render(<PersonalSection profile={{ ...empty, fullName: "Viejo" }} hasMasterResume />)
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
      fireEvent.change(screen.getByLabelText("Nombre completo"), { target: { value: "Nuevo" } })
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
      await act(async () => {
        resolveOld({ preview: { html: "<p>Viejo</p>", text: "Viejo" }, error: null })
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(screen.getByTitle("Vista previa de la firma").getAttribute("srcdoc")).toBe("<p>Nuevo</p>")
    } finally {
      vi.useRealTimers()
    }
  })

  it("si la vista previa falla muestra el error sin iframe", async () => {
    vi.useFakeTimers()
    try {
      actions.previewSignature.mockResolvedValue({ preview: null, error: "API caída" })
      render(<PersonalSection profile={empty} hasMasterResume />)
      await act(async () => { await vi.advanceTimersByTimeAsync(500) })
      expect(screen.getByRole("alert").textContent).toBe("API caída")
      expect(screen.queryByTitle("Vista previa de la firma")).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
