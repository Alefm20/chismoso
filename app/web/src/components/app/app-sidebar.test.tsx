import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { AppSidebar } from "./app-sidebar"
import { NAV, NAV_GROUPS } from "./nav/nav.config"

// Con todos los permisos: el filtro se prueba en nav/visible-nav.test.tsx.
vi.mock("@/components/ds/permissions/permissions", () => ({ usePermissions: () => ({ can: () => true }) }))
const nav = vi.hoisted(() => ({ pathname: "/settings/users" }))
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }))
vi.mock("@/components/app/theme-mode-switch", () => ({ ThemeModeSwitch: () => null }))

afterEach(() => {
  cleanup()
  nav.pathname = "/settings/users"
})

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
    for (const n of NAV.filter((n) => !n.ready)) expect(screen.getByRole("link", { name: `${n.label} Pronto` })).toBeTruthy()
    expect(screen.queryAllByText("Pronto")).toHaveLength(NAV.filter((n) => !n.ready).length)
  })

  it.each([
    ["/", ["/"]],
    ["/settings", ["/settings"]],
    ["/settings/users", ["/settings/users"]],
    // Está en otro grupo que /settings: no se marcan las dos.
    ["/settings/tiodomin", ["/settings/tiodomin"]],
    ["/products/123", ["/products"]],
    ["/productsx", []],
    ["/desconocida", []],
  ])("en %s marca solo la pantalla más concreta", (pathname, expected) => {
    nav.pathname = pathname
    render(<AppSidebar />)
    const current = screen.getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "page")
    expect(current.map((l) => l.getAttribute("href"))).toEqual(expected)
  })

  it("es la navegación principal", () => {
    render(<AppSidebar />)
    expect(within(screen.getByRole("navigation", { name: "Principal" })).getAllByRole("link")).toHaveLength(NAV.length)
  })

  it("se despliega con el foco del teclado y se recoge al salir", async () => {
    render(<AppSidebar />)
    const group = screen.getByRole("group", { name: "Mercado" })
    const [first, second] = within(group).getAllByRole("link")
    const opacity = () => within(group).getByText("Competencias").style.opacity
    await waitFor(() => expect(opacity()).toBe("0"))
    fireEvent.keyDown(document.body, { key: "Tab" })
    act(() => first.focus())
    await waitFor(() => expect(opacity()).toBe("1"))
    act(() => second.focus())
    expect(group.dataset.open).toBe("true")
    // El ratón que pasa por encima y se va no lo recoge mientras tiene el foco.
    fireEvent.mouseEnter(group)
    fireEvent.mouseLeave(group)
    expect(group.dataset.open).toBe("true")
    act(() => second.blur())
    await waitFor(() => expect(opacity()).toBe("0"))
  })
})
