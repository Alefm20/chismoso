import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { pickOption } from "@/components/ds/forms/pick-option.test-data"
import type { AutonomyPolicies } from "@/lib/api/autonomy-types"

const updateSystemSettings = vi.fn<(input: unknown) => Promise<{ error: string | null }>>(async () => ({ error: null }))
vi.mock("@/server-actions/system-settings", () => ({ updateSystemSettings }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const { AutonomyPoliciesSection } = await import("./autonomy-policies-section")

const policies: AutonomyPolicies = {
  search: "AUTONOMOUS",
  assess: "AUTONOMOUS",
  send: "EXTERNAL",
}

afterEach(() => {
  cleanup()
  updateSystemSettings.mockClear()
})

describe("AutonomyPoliciesSection", () => {
  it("muestra «Enviar» fijo en aprobación externa y deshabilitado, y dice por qué", () => {
    render(<AutonomyPoliciesSection policies={policies} />)
    const send = screen.getByRole("combobox", { name: "Enviar" }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    expect(send.textContent).toContain("Siempre lo aprueba una persona")
    expect(screen.getByText(/nada sale de Chismoso/)).toBeTruthy()
    expect(document.body.textContent).not.toContain("RULE-")
  })

  it("guardar envía solo el delta de lo cambiado", async () => {
    render(<AutonomyPoliciesSection policies={policies} />)
    await pickOption("Buscar", "Lo prepara y espera")
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Guardar autonomía" }))
    })
    expect(updateSystemSettings).toHaveBeenCalledWith({ autonomyPolicies: { search: "PREPARE" } })
  })
})
