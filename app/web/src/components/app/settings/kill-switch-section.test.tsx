import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

const setKillSwitch = vi.fn<(enabled: boolean) => Promise<{ error: string | null }>>(async () => ({ error: null }))
vi.mock("@/server-actions/system-settings", () => ({ setKillSwitch }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const { KillSwitchSection } = await import("./kill-switch-section")

afterEach(() => {
  cleanup()
  setKillSwitch.mockClear()
})

describe("KillSwitchSection", () => {
  it("pide confirmación antes de activar la parada", async () => {
    render(<KillSwitchSection enabled={false} enabledAt={null} />)
    expect(screen.getByText(/deja de trabajar en segundo plano/)).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Activar parada de emergencia" }))
    })
    expect(setKillSwitch).not.toHaveBeenCalled()
    expect(await screen.findByText("¿Activar la parada de emergencia?")).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sí, activar" }))
    })
    expect(setKillSwitch).toHaveBeenCalledWith(true)
  })

  it("cancelar no llama a la action", async () => {
    render(<KillSwitchSection enabled={true} enabledAt={null} />)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Desactivar parada de emergencia" }))
    })
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }))
    })
    expect(setKillSwitch).not.toHaveBeenCalled()
  })
})
