import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import { AppSidebar } from "../app-sidebar"

vi.mock("next/navigation", () => ({ usePathname: () => "/" }))
vi.mock("@/components/app/theme-mode-switch", () => ({ ThemeModeSwitch: () => null }))
afterEach(cleanup)

const show = (permissions: string[]) => {
  render(<PermissionsProvider permissions={permissions}><AppSidebar /></PermissionsProvider>)
  return { links: screen.getAllByRole("link").map((l) => l.getAttribute("href")), groups: screen.getAllByRole("group").map((g) => g.getAttribute("aria-label")) }
}

describe("menú según los permisos", () => {
  it("oculta las pantallas sin permiso y los grupos que se quedan vacíos", () => {
    const { links, groups } = show(["catalogo.ver", "usuarios.ver"])
    expect(links).toEqual(["/", "/notifications", "/products", "/settings/users"])
    expect(groups).toEqual(["Inicio", "Nuestra tienda", "Ajustes"])
  })
  it("sin permisos quedan solo las que ve cualquiera", () => expect(show([]).links).toEqual(["/", "/notifications"]))
})
