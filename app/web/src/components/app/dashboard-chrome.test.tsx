import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { DashboardChrome } from "./dashboard-chrome"

const nav = vi.hoisted(() => ({ pathname: "/" }))
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }))

afterEach(cleanup)

function renderAt(pathname: string) {
  nav.pathname = pathname
  render(
    <DashboardChrome
      header={<header>cabecera</header>}
      sidebar={<nav>barra</nav>}
      assistant={<aside>widget</aside>}
      tray={<div>bandeja</div>}
    >
      <p>contenido</p>
    </DashboardChrome>,
  )
}

describe("DashboardChrome", () => {
  it.each(["/", "/companies", "/assistant/otra"])("en %s pinta cabecera, barra, asistente y bandeja", (path) => {
    renderAt(path)
    for (const t of ["cabecera", "barra", "widget", "bandeja", "contenido"]) expect(screen.getByText(t)).toBeTruthy()
  })

  it("en /assistant solo pinta el contenido, a pantalla completa", () => {
    renderAt("/assistant")
    expect(screen.getByText("contenido")).toBeTruthy()
    for (const t of ["cabecera", "barra", "widget", "bandeja"]) expect(screen.queryByText(t)).toBeNull()
  })

  // Regresión: con una conversación larga la caja de texto quedaba fuera de la
  // pantalla porque el envoltorio de template.tsx crecía (min-height: auto).
  it("en /assistant el contenedor fija el alto y deja encoger a su hijo", () => {
    renderAt("/assistant")
    const shell = screen.getByText("contenido").parentElement as HTMLElement
    for (const c of ["h-dvh", "overflow-hidden", "[&>*]:min-h-0"]) expect(shell.className.split(" ")).toContain(c)
  })

  // Rutas ajustadas al alto (FIT_PATHS): la pantalla mide la ventana menos la
  // cabecera y solo hace scroll su tabla; en móvil vuelve al scroll de página.
  it("en /companies el contenido se ajusta al alto de la ventana desde md", () => {
    renderAt("/companies")
    const content = screen.getByText("contenido").parentElement as HTMLElement
    const classes = content.className.split(" ")
    for (const c of ["md:h-[calc(100dvh-3.5rem)]", "md:overflow-hidden", "[&>*]:min-h-0"]) expect(classes).toContain(c)
  })

  it("en el resto de rutas el contenido no fija alto", () => {
    renderAt("/")
    const content = screen.getByText("contenido").parentElement as HTMLElement
    expect(content.className).not.toContain("100dvh")
  })
})
