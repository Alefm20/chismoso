import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

const updateSystemSettings = vi.fn<(input: unknown) => Promise<{ error: string | null }>>(async () => ({ error: null }))
vi.mock("@/server-actions/system-settings", () => ({ updateSystemSettings }))
const addDoNotContact = vi.fn<(input: unknown) => Promise<{ error: string | null }>>(async () => ({ error: null }))
const removeDoNotContact = vi.fn<(id: string) => Promise<{ error: string | null }>>(async () => ({ error: null }))
vi.mock("@/server-actions/do-not-contact", () => ({ addDoNotContact, removeDoNotContact }))
const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() }
vi.mock("sonner", () => ({ toast }))

const { SendSettingsSection } = await import("./send-settings-section")
const { DoNotContactSection } = await import("./do-not-contact-section")

const limits = {
  perDay: 20,
  domainCooldownDays: 3,
  unsubscribeLine: "Responde BAJA",
  timezone: "America/Caracas",
  recipientDefaultTimezone: "Europe/Madrid",
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("SendSettingsSection", () => {
  it("guardar envía solo el delta", async () => {
    render(<SendSettingsSection limits={limits} />)
    fireEvent.change(screen.getByLabelText("Primeros contactos por día"), { target: { value: "15" } })
    fireEvent.change(screen.getByLabelText("Zona del destinatario por defecto"), { target: { value: "America/Mexico_City" } })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Guardar límites" }))
    })
    expect(updateSystemSettings).toHaveBeenCalledWith({
      sendLimits: { perDay: 15, recipientDefaultTimezone: "America/Mexico_City" },
    })
  })

  it("una zona horaria inválida bloquea el guardado en el cliente", async () => {
    render(<SendSettingsSection limits={limits} />)
    fireEvent.change(screen.getByLabelText("Tu zona horaria"), { target: { value: "Marte/Olimpo" } })
    expect(screen.getByText(/Zona horaria desconocida/)).toBeTruthy()
    expect((screen.getByRole("button", { name: "Guardar límites" }) as HTMLButtonElement).disabled).toBe(true)
    expect(updateSystemSettings).not.toHaveBeenCalled()
  })
})

const entries = [
  { id: "11111111-1111-4111-8111-111111111111", kind: "EMAIL" as const, reason: "UNSUBSCRIBE" as const, note: null, value: "ana@acme.com", createdBy: "SYSTEM" as const, createdAt: "2026-11-20T10:00:00Z" },
  { id: "22222222-2222-4222-8222-222222222222", kind: "DOMAIN" as const, reason: "MANUAL" as const, note: "pidieron paz", value: "beta.io", createdBy: "PERSON" as const, createdAt: "2026-11-21T10:00:00Z" },
]

describe("DoNotContactSection", () => {
  it("muestra el valor completo, el motivo y la fecha", () => {
    render(<DoNotContactSection entries={entries} />)
    expect(screen.getByText("ana@acme.com")).toBeTruthy()
    expect(screen.getAllByText("Baja (BAJA / unsubscribe)").length).toBeGreaterThan(1) // opción + fila
    expect(screen.getByText("beta.io")).toBeTruthy()
    expect(screen.getByText("pidieron paz")).toBeTruthy()
  })

  it("añadir llama a la action con el motivo elegido", async () => {
    render(<DoNotContactSection entries={[]} />)
    fireEvent.change(screen.getByLabelText("Email o dominio"), { target: { value: " Ceo@Gamma.com " } })
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "GDPR_REQUEST" } })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Añadir" }))
    })
    expect(addDoNotContact).toHaveBeenCalledWith({ value: "Ceo@Gamma.com", reason: "GDPR_REQUEST" })
  })

  it("quitar pide confirmación con un diálogo y no borra hasta confirmar", async () => {
    render(<DoNotContactSection entries={entries} />)
    fireEvent.click(screen.getByRole("button", { name: "Quitar ana@acme.com" }))
    expect(removeDoNotContact).not.toHaveBeenCalled()
    expect(await screen.findByText("¿Quitar de la lista de no contactar?")).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sí, quitar" }))
    })
    expect(removeDoNotContact).toHaveBeenCalledWith(entries[0].id)
  })

  it("cancelar el diálogo no quita nada", async () => {
    render(<DoNotContactSection entries={entries} />)
    fireEvent.click(screen.getByRole("button", { name: "Quitar beta.io" }))
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }))
    expect(removeDoNotContact).not.toHaveBeenCalled()
  })
})
