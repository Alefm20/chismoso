import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

let pathname = "/agent"
vi.mock("next/navigation", () => ({ usePathname: () => pathname }))
vi.mock("@/lib/help/help-content", () => ({
  HELP_CONTENT: {
    "/agent": {
      title: "Centro del agente",
      summary: "Lo que el agente sabe y hace.",
      sections: [{ title: "Tareas", actions: [{ label: "Filtro de estado", detail: "Filtra por estado." }] }],
      tips: ["Recarga para ver cambios."],
      related: [{ label: "Notificaciones", href: "/notifications" }],
    },
  },
  GENERAL_HELP: { title: "FindWork", summary: "General.", sections: [] },
}))

const { HelpMenu } = await import("./help-menu")

afterEach(() => cleanup())

describe("HelpMenu", () => {
  it("abre la ayuda de la pantalla actual con secciones, consejos y enlaces", async () => {
    render(<HelpMenu />)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Ayuda: Centro del agente" }))
    })
    expect(await screen.findByRole("heading", { name: "Centro del agente" })).toBeTruthy()
    expect(screen.getByText("Filtro de estado")).toBeTruthy()
    expect(screen.getByText("Filtra por estado.")).toBeTruthy()
    expect(screen.getByText("Recarga para ver cambios.")).toBeTruthy()
    expect(screen.getByRole("link", { name: /Notificaciones/ }).getAttribute("href")).toBe("/notifications")
  })

  it("Esc cierra el panel", async () => {
    render(<HelpMenu />)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Ayuda/ }))
    })
    const heading = await screen.findByRole("heading", { name: "Centro del agente" })
    await act(async () => {
      fireEvent.keyDown(heading, { key: "Escape" })
    })
    expect(screen.queryByRole("heading", { name: "Centro del agente" })).toBeNull()
  })

  it("en una ruta sin entrada muestra la ayuda general", async () => {
    pathname = "/desconocida"
    render(<HelpMenu />)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Ayuda: FindWork" }))
    })
    expect(await screen.findByRole("heading", { name: "FindWork" })).toBeTruthy()
    pathname = "/agent"
  })
})
