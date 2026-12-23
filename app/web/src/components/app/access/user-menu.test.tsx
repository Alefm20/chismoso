import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ change: vi.fn(), logout: vi.fn() }))
vi.mock("@/lib/actions/account", () => ({ changePasswordAction: m.change }))
vi.mock("@/lib/actions/auth", () => ({ logoutAction: m.logout }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
const { UserMenu } = await import("./user-menu")
const { SessionProvider } = await import("@/lib/session/session-provider")

beforeEach(async () => {
  render(
    <SessionProvider me={{ user: { id: "yo", email: "yo@example.com", name: "Yo Misma" }, tenants: [], activeTenantId: "t", role: { id: "r", key: "a", name: "Encargada" }, permissions: [] }}>
      <UserMenu />
    </SessionProvider>,
  )
  fireEvent.click(screen.getByRole("button", { name: "Tu cuenta: Yo Misma" }))
  fireEvent.click(await screen.findByRole("menuitem", { name: "Cambiar mi contraseña" }))
  await screen.findByRole("dialog")
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe("cambiar mi contraseña desde el menú", () => {
  it("no manda nada si la repetida no coincide", async () => {
    fill("Contraseña actual", "clave-vieja-1")
    fill("Contraseña nueva", "clave-nueva-1")
    fill("Repite la nueva", "otra-cosa-1")
    fireEvent.click(screen.getByRole("button", { name: "Cambiar contraseña" }))
    expect(await screen.findByText("No coincide")).toBeTruthy()
    expect(m.change).not.toHaveBeenCalled()
  })

  it("si la actual falla, sigue abierto y lo dice; si va bien, se cierra", async () => {
    fill("Contraseña actual", "mala-mala")
    fill("Contraseña nueva", "clave-nueva-1")
    fill("Repite la nueva", "clave-nueva-1")
    m.change.mockResolvedValueOnce({ data: null, error: "No cambiada", status: 422, fieldErrors: { currentPassword: "La contraseña actual no es correcta." } })
    fireEvent.click(screen.getByRole("button", { name: "Cambiar contraseña" }))
    expect(await screen.findByText("La contraseña actual no es correcta.")).toBeTruthy()
    m.change.mockResolvedValueOnce({ data: { redirectTo: null }, error: null })
    fireEvent.click(screen.getByRole("button", { name: "Cambiar contraseña" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(m.change).toHaveBeenLastCalledWith({ currentPassword: "mala-mala", newPassword: "clave-nueva-1" })
  })
})
