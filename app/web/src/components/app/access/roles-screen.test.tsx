import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const actions = vi.hoisted(() => ({ listRoles: vi.fn(), listPermissions: vi.fn(), createRole: vi.fn(), updateRole: vi.fn(), archiveRole: vi.fn() }))
vi.mock("@/server-actions/access", () => actions)
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const { RolesScreen, permissionMatrix } = await import("./roles-screen")
const { SessionProvider } = await import("@/lib/session/session-provider")

const ok = <T,>(data: T) => ({ data, error: null })
const MINE = ["roles.ver", "roles.gestionar", "tasas.ver"]
const role = (id: string, name: string, permissions: string[], isTemplate = false) => ({ id, key: id, name, isTemplate, permissions, memberCount: 0 })
const permissions = [
  { key: "tasas.ver", description: "Ver tasas", risk: "BAJO" },
  { key: "tasas.editar", description: "Editar tasas", risk: "MEDIO" },
  { key: "roles.ver", description: "Ver roles", risk: "BAJO" },
]

async function show(mine = MINE) {
  render(
    <SessionProvider me={{ user: { id: "yo", email: "yo@example.com", name: null }, tenants: [], activeTenantId: "t", role: { id: "mio", key: "mio", name: "Mío" }, permissions: mine }}>
      <RolesScreen />
    </SessionProvider>,
  )
  await screen.findByRole("heading", { level: 2, name: "Dueño" })
}
const pick = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const box = (name: string) => screen.getByRole("checkbox", { name })
const disabled = (el: HTMLElement) => el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true"

beforeEach(() => {
  actions.listRoles.mockResolvedValue(ok([role("d", "Dueño", ["tasas.ver", "tasas.editar", "roles.ver"], true), role("mio", "Mío", MINE), role("v", "Ventas 2", ["roles.ver"])]))
  actions.listPermissions.mockResolvedValue(ok(permissions))
  actions.updateRole.mockResolvedValue(ok({}))
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("pantalla de roles", () => {
  it("agrupa los permisos por recurso y acción", () => {
    const m = permissionMatrix(permissions as never)
    expect(m.resources).toEqual(["tasas", "roles"])
    expect(m.actions).toEqual(["ver", "editar"])
  })

  it("los de fábrica y el propio no se pueden cambiar", async () => {
    await show()
    expect(disabled(box("Tasas: Ver"))).toBe(true)
    pick(/^Mío/)
    expect(disabled(box("Tasas: Ver"))).toBe(true)
    expect(screen.queryByRole("button", { name: "Guardar permisos" })).toBeNull()
  })

  it("no deja conceder un permiso que no se tiene", async () => {
    await show()
    pick(/^Ventas 2/)
    expect(disabled(box("Tasas: Ver"))).toBe(false)
    expect(disabled(box("Tasas: Editar"))).toBe(true)
  })

  it("al ampliar un rol avisa, antes de guardar, de que se anulan sus enlaces e invitaciones", async () => {
    await show()
    pick(/^Ventas 2/)
    expect(screen.queryByText(/invitaciones y los enlaces/)).toBeNull()
    fireEvent.click(box("Tasas: Ver"))
    expect(screen.getByText(/invitaciones y los enlaces/)).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Guardar permisos" })))
    await waitFor(() => expect(actions.updateRole).toHaveBeenCalledWith("v", { permissions: ["roles.ver", "tasas.ver"] }))
  })

  it("quitar permisos no necesita ese aviso", async () => {
    await show()
    pick(/^Ventas 2/)
    fireEvent.click(box("Roles: Ver"))
    expect(screen.queryByText(/invitaciones y los enlaces/)).toBeNull()
  })
})
