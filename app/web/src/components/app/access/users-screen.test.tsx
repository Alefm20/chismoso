import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { usersHelp } from "@/lib/help/content/users"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const actions = vi.hoisted(() => ({ listUsers: vi.fn(), listRoles: vi.fn(), inviteUser: vi.fn(), updateUser: vi.fn(), createResetLink: vi.fn(), cancelInvitation: vi.fn() }))
vi.mock("@/server-actions/access", () => actions)
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

const { UsersScreen } = await import("./users-screen")
const { SessionProvider } = await import("@/lib/session/session-provider")

const VER = ["usuarios.ver", "roles.ver"]
const ALL = [...VER, "usuarios.gestionar"]
const ok = <T,>(data: T) => ({ data, error: null })
const members = [
  { userId: "yo", email: "yo@example.com", name: "Yo Misma", status: "ACTIVO", roleId: "r1", roleName: "Encargada" },
  { userId: "u2", email: "luis@example.com", name: "Luis", status: "ACTIVO", roleId: "r2", roleName: "Lectura" },
  { userId: "u3", email: "jefa@example.com", name: "Jefa", status: "ACTIVO", roleId: "r3", roleName: "Dueño" },
]
const roles = [
  { id: "r1", key: "a", name: "Encargada", isTemplate: false, permissions: ALL, memberCount: 1 },
  { id: "r2", key: "b", name: "Lectura", isTemplate: false, permissions: VER, memberCount: 1 },
  { id: "r3", key: "dueno", name: "Dueño", isTemplate: true, permissions: [...ALL, "ia.configurar"], memberCount: 1 },
]

async function show(permissions = ALL) {
  render(
    <SessionProvider me={{ user: { id: "yo", email: "yo@example.com", name: "Yo Misma" }, tenants: [], activeTenantId: "t", role: { id: "r1", key: "a", name: "Encargada" }, permissions }}>
      <UsersScreen />
    </SessionProvider>,
  )
  await screen.findByText("luis@example.com")
}
const row = (text: string) => screen.getByText(text).closest("tr")!

beforeEach(() => {
  actions.listUsers.mockResolvedValue(ok({ members, invitations: [{ id: "i1", email: "nueva@example.com", roleId: "r2", roleName: "Lectura", expiresAt: "2026-12-30T12:00:00Z" }] }))
  actions.listRoles.mockResolvedValue(ok(roles))
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("pantalla de usuarios", () => {
  it("sin usuarios.gestionar solo se mira", async () => {
    await show(VER)
    expect(screen.queryByRole("button", { name: "Invitar" })).toBeNull()
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(screen.queryByRole("button", { name: /Desactivar|Enlace/ })).toBeNull()
    expect(screen.getByText("nueva@example.com")).toBeTruthy()
  })

  it("no ofrece nada sobre la propia cuenta ni sobre quien tiene más permisos", async () => {
    await show()
    await waitFor(() => expect(within(row("luis@example.com")).getByRole("combobox")).toBeTruthy())
    for (const email of ["yo@example.com", "jefa@example.com"]) {
      expect(within(row(email)).queryByRole("button")).toBeNull()
      expect(within(row(email)).queryByRole("combobox")).toBeNull()
    }
  })

  it("el enlace de contraseña se enseña una vez, con copiar, y al cerrar desaparece", async () => {
    const link = "http://localhost:3000/recuperar/confirmar?token=abc"
    const writeText = vi.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })
    actions.createResetLink.mockResolvedValue(ok({ link, expiresAt: "2026-12-23T12:00:00Z" }))
    await show()
    fireEvent.click(await screen.findByRole("button", { name: "Enlace de contraseña para Luis" }))
    const dialog = await screen.findByRole("dialog")
    expect((within(dialog).getByLabelText("Enlace") as HTMLInputElement).value).toBe(link)
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Copiar enlace" })))
    expect(writeText).toHaveBeenCalledWith(link)
    fireEvent.click(within(dialog).getByRole("button", { name: "Ya lo he guardado" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(document.body.innerHTML).not.toContain("token=abc")
  })

  it("las acciones aparecen aunque los roles lleguen después que las personas", async () => {
    let arrive: (roles: unknown) => void = () => {}
    actions.listRoles.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
    await show()
    await act(async () => arrive(ok(roles)))
    expect(within(row("luis@example.com")).getByRole("button", { name: "Enlace de contraseña para Luis" })).toBeTruthy()
  })

  it("si no se puede desactivar, el aviso sigue abierto y dice por qué", async () => {
    actions.updateUser.mockResolvedValue({ data: null, error: "Es la única persona con el rol Dueño", status: 409 })
    await show()
    fireEvent.click(await screen.findByRole("button", { name: "Desactivar a Luis" }))
    await act(async () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Desactivar" })))
    expect(within(screen.getByRole("dialog")).getByRole("alert").textContent).toContain("única persona")
  })

  it("desactivar dice lo que ocurre: deja de ver los datos de la empresa, no que no pueda entrar", async () => {
    await show()
    fireEvent.click(await screen.findByRole("button", { name: "Desactivar a Luis" }))
    const help = usersHelp.sections.flatMap((s) => s.actions).find((a) => a.label === "Desactivar")!.detail
    for (const text of [screen.getByRole("dialog").textContent!, help]) {
      expect(text).toContain("acceso a los datos de la empresa")
      expect(text).not.toMatch(/no podrá volver a entrar|no puede entrar/)
    }
  })

  it("una invitación pendiente se retira tras confirmarlo, solo si su rol no te supera", async () => {
    const pending = (id: string, email: string, roleId: string) => ({ id, email, roleId, roleName: roleId, expiresAt: "2026-12-30T12:00:00Z" })
    actions.listUsers.mockResolvedValue(ok({ members, invitations: [pending("i1", "nueva@example.com", "r2"), pending("i2", "otra-jefa@example.com", "r3")] }))
    actions.cancelInvitation.mockResolvedValue(ok({ ok: true }))
    await show()
    fireEvent.click(await screen.findByRole("button", { name: "Retirar la invitación de nueva@example.com" }))
    expect(within(row("otra-jefa@example.com")).queryByRole("button")).toBeNull()
    const loads = actions.listUsers.mock.calls.length
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Retirar" }))
    await waitFor(() => expect(actions.cancelInvitation).toHaveBeenCalledWith("i1"))
    await waitFor(() => expect(actions.listUsers.mock.calls.length).toBeGreaterThan(loads))
  })

  it("un fallo al cargar se explica y se puede reintentar", async () => {
    actions.listUsers.mockResolvedValueOnce({ data: null, error: "No va", status: 500 })
    render(
      <SessionProvider me={{ user: { id: "yo", email: "yo@example.com", name: null }, tenants: [], activeTenantId: "t", role: null, permissions: VER }}>
        <UsersScreen />
      </SessionProvider>,
    )
    expect(await screen.findByText("No va")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(await screen.findByText("luis@example.com")).toBeTruthy()
  })
})
