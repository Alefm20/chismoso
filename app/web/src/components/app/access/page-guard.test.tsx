import { beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { ApiError } from "@/lib/api/api-errors"

const session = vi.hoisted(() => ({ getMe: vi.fn() }))
vi.mock("@/lib/session/server", () => session)
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), unstable_rethrow: (e: { digest?: string }) => { if (e?.digest) throw e } }))

const { Guard } = await import("./page-guard")

const me = (permissions: string[], activeTenantId: string | null = "t1") => ({ user: { id: "u", email: "a@example.com", name: "Ana" }, tenants: [], activeTenantId, role: null, permissions })
const show = async (permission: Parameters<typeof Guard>[0]["permission"]) => {
  cleanup()
  render(await Guard({ permission, children: <p>secreto</p> }))
}

beforeEach(() => vi.resetAllMocks())

describe("PageGuard", () => {
  it("con el permiso muestra la página", async () => {
    session.getMe.mockResolvedValue(me(["catalogo.ver"]))
    await show("catalogo.ver")
    expect(screen.getByText("secreto")).toBeTruthy()
  })

  it("sin el permiso lo dice, sin redirigir ni mostrar nada de la página", async () => {
    session.getMe.mockResolvedValue(me(["catalogo.ver"]))
    await show("usuarios.ver")
    expect(screen.queryByText("secreto")).toBeNull()
    expect(screen.getByRole("heading", { name: "No tienes permiso para ver esto" })).toBeTruthy()
  })

  it("sin empresa activa no abre ni las páginas que ve cualquiera", async () => {
    session.getMe.mockResolvedValue(me([], null))
    await show(null)
    expect(screen.queryByText("secreto")).toBeNull()
    expect(screen.getByText(/no pertenece a ninguna empresa/)).toBeTruthy()
  })

  it("si la API falla no se abre; la redirección a /login sigue su camino", async () => {
    session.getMe.mockRejectedValue(new ApiError(500, "fallo"))
    await show(null)
    expect(screen.queryByText("secreto")).toBeNull()
    expect(screen.getByRole("alert")).toBeTruthy()
    session.getMe.mockRejectedValue(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" }))
    await expect(Guard({ permission: null, children: null })).rejects.toThrow("NEXT_REDIRECT")
  })
})
