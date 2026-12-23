import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { AutonomyPolicies } from "@/lib/api/autonomy-types"

const updateSystemSettings = vi.fn<(input: unknown) => Promise<{ error: string | null }>>(async () => ({ error: null }))
vi.mock("@/server-actions/system-settings", () => ({ updateSystemSettings }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const { AutonomyPoliciesSection } = await import("./autonomy-policies-section")

const policies: AutonomyPolicies = {
  search: "AUTONOMOUS",
  enrich_company: "AUTONOMOUS",
  assess: "AUTONOMOUS",
  propose_companies: "PREPARE",
  create_company_target: "PREPARE",
  draft_outreach: "PREPARE",
  resume_version: "PREPARE",
  send: "EXTERNAL",
}

afterEach(() => {
  cleanup()
  updateSystemSettings.mockClear()
})

describe("AutonomyPoliciesSection", () => {
  it("muestra «Enviar» fijo en aprobación externa y deshabilitado, con nota de RULE-001", () => {
    render(<AutonomyPoliciesSection policies={policies} />)
    const send = screen.getByLabelText("Enviar") as HTMLSelectElement
    expect(send.disabled).toBe(true)
    expect(send.value).toBe("EXTERNAL")
    expect(screen.getByText(/RULE-001/)).toBeTruthy()
  })

  it("guardar envía solo el delta de lo cambiado", async () => {
    render(<AutonomyPoliciesSection policies={policies} />)
    fireEvent.change(screen.getByLabelText("Buscar"), { target: { value: "PREPARE" } })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Guardar autonomía" }))
    })
    expect(updateSystemSettings).toHaveBeenCalledWith({ autonomyPolicies: { search: "PREPARE" } })
  })
})
