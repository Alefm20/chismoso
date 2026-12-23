import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen, within } from "@testing-library/react"
import { AppSidebar } from "./app-sidebar"
import { NAV, NAV_GROUPS } from "./nav/nav.config"

vi.mock("next/navigation", () => ({ usePathname: () => "/settings/users" }))
// Con todos los permisos: el filtro se prueba en nav/visible-nav.test.tsx.
vi.mock("@/components/ds/permissions/permissions", () => ({ usePermissions: () => ({ can: () => true }) }))
vi.mock("@/components/app/theme-mode-switch", () => ({ ThemeModeSwitch: () => null }))

afterEach(cleanup)

describe("AppSidebar", () => {
  it("pinta los grupos de NAV con sus enlaces, en orden", () => {
    render(<AppSidebar />)
    expect(screen.getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(NAV_GROUPS)
    for (const group of NAV_GROUPS) {
      const links = within(screen.getByRole("group", { name: group })).getAllByRole("link")
      expect(links.map((l) => l.getAttribute("href"))).toEqual(NAV.filter((n) => n.group === group).map((n) => n.href))
    }
  })

  it("avisa de las que están en preparación y solo de esas", () => {
    render(<AppSidebar />)
    expect(screen.getByRole("link", { name: /^Ofertas.*Pronto$/ })).toBeTruthy()
    expect(screen.getAllByText("Pronto")).toHaveLength(NAV.filter((n) => !n.ready).length)
  })

  it("marca solo la página abierta, no la que la contiene", () => {
    render(<AppSidebar />)
    const current = screen.getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "page")
    expect(current.map((l) => l.getAttribute("href"))).toEqual(["/settings/users"])
  })
})
